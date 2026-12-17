// Local HTTP server that answers like AWS, so the tests need neither credentials nor network.

import http from 'node:http'
import https from 'node:https'

const HOSTS = {
  cloudfront: /^cloudfront\./,
  oidc: /^oidc\./,
  sso: /^portal\.sso\./,
  sts: /^sts\./
}

const getService = host =>
  Object.keys(HOSTS).find(service => HOSTS[service].test(host)) ?? 's3'

const RESPONSES = {
  cloudfront: {
    status: 201,
    body: '<Invalidation><Id>anInvalidationId</Id></Invalidation>'
  },
  s3: {status: 200, body: ''}
}

export const createFakeAws = () => {
  let requests, handler, inFlight, maxInFlight, delay

  const reset = () => {
    requests = []
    handler = undefined
    inFlight = 0
    maxInFlight = 0
    delay = 0
  }
  reset()

  const server = http.createServer((req, res) => {
    // Other programs, like terminals that look for dev servers, may request the port
    if (req.headers.accept?.startsWith('text/html')) {
      res.writeHead(404)
      return res.end()
    }

    maxInFlight = Math.max(maxInFlight, ++inFlight)
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () =>
      setTimeout(() => {
        inFlight--
        const {method, headers, url} = req
        const request = {
          service: getService(headers.host),
          method,
          host: headers.host,
          path: url,
          headers,
          body: Buffer.concat(chunks)
        }
        requests.push(request)
        const {
          status = 200,
          headers: responseHeaders,
          body = ''
        } = handler?.(request) ?? RESPONSES[request.service] ?? {}
        res.writeHead(status, responseHeaders)
        res.end(body)
      }, delay)
    )
  })

  return {
    start: () => new Promise(resolve => server.listen(0, '127.0.0.1', resolve)),
    stop: () => new Promise(resolve => server.close(resolve)),
    reset,
    /** The handler gets the request, and may return its `status`, `headers` and `body`. */
    respondWith: newHandler => {
      handler = newHandler
    },
    /** Makes every request to the service, `s3` or `cloudfront`, fail. */
    failOn: (service, {code, status = 403}) => {
      handler = request =>
        request.service === service
          ? {
              status,
              body: `<Error><Code>${code}</Code><Message>${code}</Message></Error>`
            }
          : undefined
    },
    delayResponses: ms => {
      delay = ms
    },
    get port() {
      return server.address().port
    },
    get endpoint() {
      return `http://127.0.0.1:${server.address().port}`
    },
    get requests() {
      return requests
    },
    /** The uploaded files, to the URL of a bucket like `https://a-bucket.s3.eu-west-1.amazonaws.com`. */
    get uploads() {
      return requests
        .filter(({service}) => service === 's3')
        .map(({host, path, headers, body}) => ({
          bucket: host.split('.')[0],
          key: decodeURIComponent(path.slice(1)),
          host,
          headers,
          body
        }))
    },
    get keys() {
      return this.uploads.map(({key}) => key).sort()
    },
    get invalidations() {
      return requests
        .filter(({service}) => service === 'cloudfront')
        .map(({path, body}) => ({
          distribution: path.split('/')[3],
          paths: [...body.toString().matchAll(/<Path>([^<]*)/g)].map(
            ([, path]) => path
          )
        }))
    },
    get maxInFlight() {
      return maxInFlight
    }
  }
}

const {request} = https

/** Sends the HTTPS requests of this process to the server in that port. */
export const redirectAws = port => {
  https.request = ({hostname, headers, ...options}, callback) =>
    http.request(
      {
        ...options,
        headers: {host: hostname, ...headers},
        hostname: '127.0.0.1',
        port,
        protocol: 'http:'
      },
      callback
    )
}

export const restoreAws = () => {
  https.request = request
}

// The CLI runs in its own process: it loads this file with `node --import`.
if (process.env.FAKE_AWS_PORT) redirectAws(process.env.FAKE_AWS_PORT)
