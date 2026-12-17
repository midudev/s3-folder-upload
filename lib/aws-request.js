import crypto from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import {buffer} from 'node:stream/consumers'
import {setTimeout as sleep} from 'node:timers/promises'
import {urlToHttpOptions} from 'node:url'

const TIMEOUT = 120_000
const MAX_RETRIES = 3
const RETRYABLE_CODE = /^(RequestLimitExceeded|RequestTimeout|SlowDown|Throttl)/
// For bigger bodies, the server is asked before sending them if it accepts the request
const EXPECT_CONTINUE_SIZE = 1024 * 1024
const CONTINUE_TIMEOUT = 1000

const sha256 = data => crypto.hash('sha256', data)
const hmac = (key, data) =>
  crypto.createHmac('sha256', key).update(data).digest()

/** The domain of AWS for the region. China has its own. */
export const getDomain = region =>
  region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com'

/** Encodes the path as AWS expects it in the signature. */
export const encodePath = path =>
  encodeURIComponent(path)
    .replaceAll('%2F', '/')
    .replace(
      /[!'()*]/g,
      char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    )

const XML_ENTITIES = {amp: '&', apos: "'", gt: '>', lt: '<', quot: '"'}

/** The text of the first element with that name. */
export const readXml = (xml, name) =>
  xml
    .match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]
    .replace(/&(amp|apos|gt|lt|quot);/g, (_, entity) => XML_ENTITIES[entity])

/**
 * Adds the headers of the Signature Version 4. The names of the headers must be in lower case.
 * https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
 */
export const signHeaders = ({
  method,
  host,
  path,
  headers,
  body,
  service,
  region,
  credentials: {accessKeyId, secretAccessKey, sessionToken},
  date = new Date()
}) => {
  const timestamp = date.toISOString().replace(/[-:]|\.\d+/g, '')
  const day = timestamp.slice(0, 8)
  const scope = `${day}/${region}/${service}/aws4_request`
  const bodyHash = sha256(body)

  const signed = {
    ...headers,
    host,
    'x-amz-content-sha256': bodyHash,
    'x-amz-date': timestamp,
    ...(sessionToken && {'x-amz-security-token': sessionToken})
  }
  const names = Object.keys(signed).sort()
  const signedNames = names.join(';')
  const request = [
    method,
    path,
    '', // There are no requests with a query
    ...names.map(
      name => `${name}:${String(signed[name]).trim().replace(/\s+/g, ' ')}`
    ),
    '',
    signedNames,
    bodyHash
  ].join('\n')

  const key = [day, region, service, 'aws4_request'].reduce(
    hmac,
    `AWS4${secretAccessKey}`
  )
  const signature = hmac(
    key,
    ['AWS4-HMAC-SHA256', timestamp, scope, sha256(request)].join('\n')
  ).toString('hex')

  return {
    ...signed,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedNames}, Signature=${signature}`
  }
}

/** Sends the request once. It is not `fetch` because it changes some paths, like `/./a`. */
const send = ({endpoint, method, path, headers, body, httpOptions}) =>
  new Promise((resolve, reject) => {
    const {request} = endpoint.protocol === 'http:' ? http : https
    const size = Buffer.byteLength(body)
    const expectContinue = size >= EXPECT_CONTINUE_SIZE
    let continueTimer

    const req = request({
      ...urlToHttpOptions(endpoint),
      timeout: TIMEOUT,
      ...httpOptions,
      method,
      path,
      headers: {
        ...headers,
        ...(method !== 'GET' && {'content-length': size}),
        ...(expectContinue && {expect: '100-continue'})
      }
    })
    const sendBody = () => {
      clearTimeout(continueTimer)
      if (!req.writableEnded) req.end(body)
    }

    req.on('error', err => {
      clearTimeout(continueTimer)
      reject(err)
    })
    req.on('timeout', () => {
      const error = new Error('The connection timed out')
      req.destroy(Object.assign(error, {code: 'TimeoutError'}))
    })
    req.on('response', async response => {
      clearTimeout(continueTimer)
      try {
        const text = (await buffer(response)).toString()
        const {statusCode, headers} = response
        resolve({statusCode, headers, body: text})
      } catch (err) {
        reject(err)
      }
      // Without its body, the request does not end by itself
      if (!req.writableEnded) req.destroy()
    })

    if (expectContinue) {
      req.on('continue', sendBody)
      // Some servers never answer to it
      continueTimer = setTimeout(sendBody, CONTINUE_TIMEOUT)
    } else {
      sendBody()
    }
  })

const createError = ({statusCode, headers, body}) => {
  const code = readXml(body, 'Code') ?? String(statusCode)
  const message = readXml(body, 'Message') ?? (body || `Status ${statusCode}`)
  return Object.assign(new Error(message), {
    name: code,
    code,
    region: headers['x-amz-bucket-region'] ?? readXml(body, 'Region'),
    requestId: headers['x-amz-request-id'] ?? headers['x-amzn-requestid'],
    statusCode
  })
}

// Without a status, the request did not get a response
const isRetryable = ({code, statusCode}) =>
  !statusCode ||
  statusCode === 429 ||
  statusCode >= 500 ||
  RETRYABLE_CODE.test(code)

/**
 * Sends the request and returns the response, or throws if its status is not a 2xx. It is sent
 * again if the error looks temporary. With `credentials` it is signed, and `service` and
 * `region` are needed too.
 */
export const sendRequest = async ({
  endpoint,
  path = endpoint.pathname + endpoint.search,
  method = 'POST',
  headers = {},
  body = '',
  service,
  region,
  credentials,
  maxRetries = MAX_RETRIES,
  httpOptions
}) => {
  const request = {method, host: endpoint.host, path, headers, body}

  for (let retry = 0; ; retry++) {
    try {
      const response = await send({
        ...request,
        endpoint,
        // Each time, because the signature has the date
        headers: credentials
          ? signHeaders({...request, service, region, credentials})
          : headers,
        httpOptions
      })
      if (response.statusCode >= 300) throw createError(response)
      return response
    } catch (err) {
      if (retry >= maxRetries || !isRetryable(err)) throw err
      await sleep(Math.random() * 100 * 2 ** retry)
    }
  }
}
