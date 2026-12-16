'use strict'

// Local HTTP server that answers like S3 and CloudFront, so the tests run the real
// AWS SDK without credentials or network. This is the only file that knows the SDK.

const http = require('http')
const AWS = require('aws-sdk')

const INVALIDATION_PATH = /^\/[\d-]+\/distribution\/([^/]+)\/invalidation$/

const createFakeAws = () => {
  let uploads, invalidations, failure, inFlight, maxInFlight, delay

  const reset = () => {
    uploads = []
    invalidations = []
    failure = undefined
    inFlight = 0
    maxInFlight = 0
    delay = 0
  }
  reset()

  const respond = (req, res, body) => {
    const pathname = decodeURIComponent(req.url.split('?')[0])
    const service = INVALIDATION_PATH.test(pathname) ? 'cloudfront' : 's3'

    if (failure && failure.service === service) {
      res.writeHead(failure.status, {'Content-Type': 'application/xml'})
      return res.end(
        `<Error><Code>${failure.code}</Code><Message>${failure.code}</Message></Error>`
      )
    }

    if (service === 'cloudfront') {
      const [, distribution] = pathname.match(INVALIDATION_PATH)
      const paths = (body.toString().match(/<Path>[^<]*/g) || []).map(path =>
        path.replace('<Path>', '')
      )
      invalidations.push({distribution, paths})
      res.writeHead(201, {'Content-Type': 'application/xml'})
      return res.end('<Invalidation><Id>anInvalidationId</Id></Invalidation>')
    }

    const [, bucket, ...key] = pathname.split('/')
    uploads.push({
      bucket,
      key: key.join('/'),
      headers: req.headers,
      body
    })
    res.writeHead(200, {ETag: '"anEtag"'})
    res.end()
  }

  const server = http.createServer((req, res) => {
    // Other programs, like terminals that look for dev servers, may request the port
    if (req.method !== 'PUT' && req.method !== 'POST') {
      res.writeHead(404)
      return res.end()
    }

    maxInFlight = Math.max(maxInFlight, ++inFlight)
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () =>
      setTimeout(() => {
        inFlight--
        respond(req, res, Buffer.concat(chunks))
      }, delay)
    )
  })

  return {
    start: () => new Promise(resolve => server.listen(0, '127.0.0.1', resolve)),
    stop: () => new Promise(resolve => server.close(resolve)),
    reset,
    /** Makes every request to the service, `s3` or `cloudfront`, fail. */
    failOn: (service, {code, status = 403}) => {
      failure = {service, code, status}
    },
    delayResponses: ms => {
      delay = ms
    },
    get endpoint() {
      return `http://127.0.0.1:${server.address().port}`
    },
    get uploads() {
      return uploads
    },
    get keys() {
      return uploads.map(({key}) => key).sort()
    },
    get invalidations() {
      return invalidations
    },
    get maxInFlight() {
      return maxInFlight
    }
  }
}

/** Sends the requests of the AWS SDK in this process to the given server. */
const setEndpoint = endpoint =>
  AWS.config.update({endpoint, s3ForcePathStyle: true, maxRetries: 0})

// The CLI runs in its own process: it loads this file with `node --require`.
if (process.env.FAKE_AWS_ENDPOINT) setEndpoint(process.env.FAKE_AWS_ENDPOINT)

module.exports = {createFakeAws, setEndpoint}
