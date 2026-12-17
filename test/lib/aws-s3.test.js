import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'bun:test'

import {createCloudFront} from '../../lib/aws-cloudfront.js'
import {createS3, getBucketUrl} from '../../lib/aws-s3.js'
import {createFakeAws, redirectAws, restoreAws} from '../support/fake-aws.js'

const getCredentials = async () => ({
  accessKeyId: 'anAccessKeyId',
  secretAccessKey: 'aSecretAccessKey'
})

describe('getBucketUrl', () => {
  it.each([
    // bucket, region, other options, URL
    [
      'my-bucket',
      'eu-west-1',
      {},
      'https://my-bucket.s3.eu-west-1.amazonaws.com/'
    ],
    ['my-bucket', 'us-east-1', {}, 'https://my-bucket.s3.amazonaws.com/'],
    [
      'my-bucket',
      'cn-north-1',
      {},
      'https://my-bucket.s3.cn-north-1.amazonaws.com.cn/'
    ],
    [
      'my.bucket',
      'eu-west-1',
      {},
      'https://s3.eu-west-1.amazonaws.com/my.bucket'
    ],
    ['Old_Bucket', 'us-east-1', {}, 'https://s3.amazonaws.com/Old_Bucket'],
    [
      '10.0.0.1',
      'eu-west-1',
      {},
      'https://s3.eu-west-1.amazonaws.com/10.0.0.1'
    ],
    [
      'arn:aws:s3:eu-west-1:123456789012:accesspoint/my-point',
      'eu-west-1',
      {},
      'https://my-point-123456789012.s3-accesspoint.eu-west-1.amazonaws.com/'
    ],
    [
      'b-1',
      'nyc3',
      {endpoint: 'nyc3.digitaloceanspaces.com'},
      'https://b-1.nyc3.digitaloceanspaces.com/'
    ],
    [
      'b-1',
      'r',
      {endpoint: 'http://127.0.0.1:9000'},
      'http://127.0.0.1:9000/b-1'
    ],
    [
      'b-1',
      'r',
      {endpoint: 'https://s3.example.com/base/', s3ForcePathStyle: true},
      'https://s3.example.com/base/b-1'
    ]
  ])('Should get the URL of %s in %s %j', (bucket, region, options, url) => {
    expect(getBucketUrl({bucket, region, ...options}).href).toBe(url)
  })
})

describe('AWS clients', () => {
  const aws = createFakeAws()

  beforeAll(async () => {
    await aws.start()
    redirectAws(aws.port)
  })
  afterAll(() => {
    restoreAws()
    return aws.stop()
  })
  beforeEach(() => aws.reset())

  describe('S3', () => {
    const object = {key: 'a b/c.js', body: Buffer.from('1'), headers: {}}

    it('Should upload the file, with its hash, and return its URL', async () => {
      const s3 = createS3({
        bucket: 'a-bucket',
        region: 'eu-west-1',
        getCredentials
      })

      const url = await s3.putObject(object)

      expect(url).toBe('https://a-bucket.s3.eu-west-1.amazonaws.com/a%20b/c.js')
      expect(aws.uploads[0].key).toBe('a b/c.js')
      // The buckets with Object Lock need it
      expect(aws.uploads[0].headers['content-md5']).toBe(
        'xMpCOKC5I4INzFCab3WEmw=='
      )
    })

    it('Should find the region of the bucket, only once', async () => {
      const region = 'us-west-2'
      aws.respondWith(({host}) =>
        host.includes(region)
          ? undefined
          : {
              status: 301,
              headers: {'x-amz-bucket-region': region},
              body: '<Error><Code>PermanentRedirect</Code></Error>'
            }
      )
      const s3 = createS3({
        bucket: 'a-bucket',
        region: 'eu-west-1',
        getCredentials
      })

      const urls = await Promise.all([
        s3.putObject(object),
        s3.putObject(object)
      ])
      await s3.putObject(object)

      const url = 'https://a-bucket.s3.us-west-2.amazonaws.com/a%20b/c.js'
      expect(urls).toEqual([url, url])
      expect(aws.uploads).toHaveLength(5)
      expect(aws.uploads.at(-1).headers.authorization).toContain(
        '/us-west-2/s3/'
      )
    })

    it('Should read the region from the error too', async () => {
      aws.respondWith(({headers}) =>
        headers.authorization.includes('/eu-west-3/')
          ? undefined
          : {
              status: 400,
              body: '<Error><Code>AuthorizationHeaderMalformed</Code><Region>eu-west-3</Region></Error>'
            }
      )
      const s3 = createS3({
        bucket: 'a-bucket',
        region: 'us-east-1',
        getCredentials
      })

      expect(await s3.putObject(object)).toContain('.s3.eu-west-3.')
    })
  })

  describe('CloudFront', () => {
    it.each([
      ['eu-west-1', 'cloudfront.amazonaws.com', 'us-east-1'],
      [
        'cn-north-1',
        'cloudfront.cn-northwest-1.amazonaws.com.cn',
        'cn-northwest-1'
      ]
    ])(
      'Should create the invalidation from %s',
      async (region, host, signed) => {
        const cloudFront = createCloudFront({region, getCredentials})

        const id = await cloudFront.createInvalidation({
          distribution: 'anId',
          paths: ['/<a>&b/*']
        })

        expect(id).toBe('anInvalidationId')
        expect(aws.requests[0]).toMatchObject({
          host,
          method: 'POST',
          path: '/2020-05-31/distribution/anId/invalidation'
        })
        expect(aws.requests[0].headers.authorization).toContain(
          `/${signed}/cloudfront/`
        )
        expect(aws.requests[0].body.toString()).toMatch(
          /^<InvalidationBatch xmlns="http:\/\/cloudfront.amazonaws.com\/doc\/2020-05-31\/"><Paths><Quantity>1<\/Quantity><Items><Path>\/&lt;a&gt;&amp;b\/\*<\/Path><\/Items><\/Paths><CallerReference>\d+<\/CallerReference><\/InvalidationBatch>$/
        )
      }
    )
  })
})
