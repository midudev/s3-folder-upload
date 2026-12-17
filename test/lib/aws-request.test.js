import http from 'node:http'
import net from 'node:net'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it
} from 'bun:test'

import {
  encodePath,
  readXml,
  sendRequest,
  signHeaders
} from '../../lib/aws-request.js'
import {createFakeAws} from '../support/fake-aws.js'

describe('AWS requests', () => {
  describe('signHeaders', () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
    const example = {
      host: 'examplebucket.s3.amazonaws.com',
      service: 's3',
      region: 'us-east-1',
      credentials: {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
      },
      date: new Date('2013-05-24T00:00:00Z')
    }

    it('Should sign as the examples of AWS', () => {
      const get = signHeaders({
        ...example,
        method: 'GET',
        path: '/test.txt',
        headers: {range: 'bytes=0-9'},
        body: ''
      })
      const put = signHeaders({
        ...example,
        method: 'PUT',
        path: '/test%24file.text',
        headers: {
          date: 'Fri, 24 May 2013 00:00:00 GMT',
          'x-amz-storage-class': 'REDUCED_REDUNDANCY'
        },
        body: 'Welcome to Amazon S3.'
      })

      expect(get.authorization).toBe(
        'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
      )
      expect(put.authorization).toEndWith(
        'Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd'
      )
    })

    it('Should sign the session token', () => {
      const headers = signHeaders({
        ...example,
        credentials: {...example.credentials, sessionToken: 'aToken'},
        method: 'GET',
        path: '/',
        headers: {},
        body: ''
      })

      expect(headers['x-amz-security-token']).toBe('aToken')
      expect(headers.authorization).toContain('x-amz-security-token')
    })
  })

  it('Should encode the paths as AWS', () => {
    expect(encodePath("a b/ñ&(1) [x]!*'+,;=@$~#%25?.js")).toBe(
      'a%20b/%C3%B1%26%281%29%20%5Bx%5D%21%2A%27%2B%2C%3B%3D%40%24~%23%2525%3F.js'
    )
    expect(encodePath('/v1/./%2F')).toBe('/v1/./%252F')
  })

  it('Should read the text of an XML element', () => {
    const xml = '<a><Code>x &lt;&amp;amp;&gt; &quot;y&apos;</Code></a>'

    expect(readXml(xml, 'Code')).toBe(`x <&amp;> "y'`)
    expect(readXml(xml, 'Message')).toBeUndefined()
  })

  describe('sendRequest', () => {
    const aws = createFakeAws()
    const send = options =>
      sendRequest({endpoint: new URL('/path?a=1', aws.endpoint), ...options})
    const rejection = promise =>
      promise.then(
        () => {
          throw new Error('The promise should be rejected')
        },
        err => err
      )

    beforeAll(() => aws.start())
    afterAll(() => aws.stop())
    beforeEach(() => aws.reset())

    it('Should send the request and return the response', async () => {
      aws.respondWith(() => ({status: 201, headers: {etag: 'b'}, body: 'ñ'}))

      const response = await send({headers: {'x-a': '1'}, body: 'content'})

      expect(response).toMatchObject({
        statusCode: 201,
        headers: {etag: 'b'},
        body: 'ñ'
      })
      expect(aws.requests).toHaveLength(1)
      expect(aws.requests[0]).toMatchObject({method: 'POST', path: '/path?a=1'})
      expect(aws.requests[0].headers['x-a']).toBe('1')
      expect(aws.requests[0].headers).not.toHaveProperty('authorization')
      expect(aws.requests[0].body.toString()).toBe('content')
    })

    it.each([
      ['the server fails', {status: 500}],
      ['there are too many requests', {status: 429}],
      [
        'the upload was too slow',
        {status: 400, body: '<Code>RequestTimeout</Code>'}
      ]
    ])('Should try again if %s', async (_, failure) => {
      aws.respondWith(() => (aws.requests.length < 3 ? failure : undefined))

      await send()

      expect(aws.requests).toHaveLength(3)
    })

    it('Should fail after 3 retries, or the given ones', async () => {
      aws.respondWith(() => ({status: 503}))

      const err = await rejection(send())
      expect(err).toMatchObject({code: '503', statusCode: 503})
      expect(aws.requests).toHaveLength(4)

      aws.reset()
      aws.respondWith(() => ({status: 503}))
      await rejection(send({maxRetries: 0}))
      expect(aws.requests).toHaveLength(1)
    })

    it('Should not try again the other errors', async () => {
      aws.respondWith(() => ({
        status: 403,
        headers: {'x-amz-request-id': 'anId'},
        body: '<Error><Code>AccessDenied</Code><Message>No &amp; no</Message></Error>'
      }))

      const err = await rejection(send())

      expect(err).toBeInstanceOf(Error)
      expect(err).toMatchObject({
        name: 'AccessDenied',
        code: 'AccessDenied',
        message: 'No & no',
        requestId: 'anId',
        statusCode: 403
      })
      expect(aws.requests).toHaveLength(1)
    })

    it('Should try again if it cannot connect', async () => {
      let connections = 0
      const server = net.createServer(socket => {
        connections++
        socket.destroy()
      })
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

      const endpoint = new URL(`http://127.0.0.1:${server.address().port}`)
      const err = await rejection(sendRequest({endpoint, maxRetries: 1}))
      server.close()

      expect(err).toBeInstanceOf(Error)
      expect(connections).toBe(2)
    })

    it('Should fail if the server does not answer', async () => {
      aws.delayResponses(300)

      const err = await rejection(
        send({maxRetries: 0, httpOptions: {timeout: 30}})
      )

      expect(err.code).toBe('TimeoutError')
    })
  })

  describe('big bodies', () => {
    const body = Buffer.alloc(1024 * 1024, 'a')
    let server

    const start = listeners => {
      server = http.createServer()
      for (const [event, listener] of Object.entries(listeners)) {
        server.on(event, listener)
      }
      return new Promise(resolve =>
        server.listen(0, '127.0.0.1', () =>
          resolve(new URL(`http://127.0.0.1:${server.address().port}`))
        )
      )
    }
    const readSize = async req => {
      let size = 0
      for await (const chunk of req) size += chunk.length
      return size
    }

    afterEach(() => {
      server.closeAllConnections()
      server.close()
    })

    it('Should be sent', async () => {
      const endpoint = await start({
        request: async (req, res) => res.end(String(await readSize(req)))
      })

      const response = await sendRequest({endpoint, body})

      expect(response.body).toBe(String(body.length))
    })

    it('Should not be sent if the server rejects the request before', async () => {
      let size = 0
      const endpoint = await start({
        checkContinue: (req, res) => {
          req.on('data', chunk => (size += chunk.length))
          res.writeHead(403)
          res.end('<Error><Code>AccessDenied</Code></Error>')
        }
      })

      const err = await sendRequest({endpoint, body}).catch(err => err)

      expect(err.code).toBe('AccessDenied')
      expect(size).toBe(0)
    })

    it('Should be sent if the server does not say that it can continue', async () => {
      const endpoint = await start({
        checkContinue: async (req, res) => res.end(String(await readSize(req)))
      })

      const response = await sendRequest({endpoint, body})

      expect(response.body).toBe(String(body.length))
    })
  })
})
