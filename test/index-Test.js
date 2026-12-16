const path = require('path')
const expect = require('chai').expect
const sinon = require('sinon')

const s3FolderUpload = require('../')
const {createFakeAws, setEndpoint} = require('./support/fake-aws')
const {createFolder, removeFolders} = require('./support/create-folder')
const knownBug = require('./support/known-bug')

const credentials = {
  accessKeyId: 'anAccessKeyId',
  bucket: 'a-bucket',
  region: 'eu-west-1',
  secretAccessKey: 'aSecretAccessKey'
}
const invalidation = {
  awsDistributionId: 'aDistributionId',
  awsInvalidationPath: '/js/*'
}

/** The error the promise is rejected with. */
const rejection = promise =>
  promise.then(
    () => {
      throw new Error('The promise should be rejected')
    },
    err => err
  )

describe('s3FolderUpload', () => {
  const aws = createFakeAws()

  before(async () => {
    await aws.start()
    setEndpoint(aws.endpoint)
  })
  after(() => aws.stop())

  beforeEach(() => {
    aws.reset()
    // A failed upload ends the process, also when it is used as a library
    sinon.stub(process, 'exit')
  })
  afterEach(() => {
    process.exit.restore()
    removeFolders()
  })

  describe('files', () => {
    it('Should upload the content of every file to the bucket', async () => {
      const folder = createFolder({'app.js': 'alert(1)', 'app.css': 'a{}'})

      await s3FolderUpload(folder, credentials)

      const uploads = aws.uploads.map(({bucket, key, body}) => ({
        bucket,
        key,
        body: body.toString()
      }))
      expect(uploads).to.have.deep.members([
        {bucket: 'a-bucket', key: 'js/app.js', body: 'alert(1)'},
        {bucket: 'a-bucket', key: 'css/app.css', body: 'a{}'}
      ])
      expect(process.exit.called).to.equal(false)
    })

    it('Should not alter binary files', async () => {
      const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0a])

      await s3FolderUpload(createFolder({'logo.png': image}), credentials)

      expect(aws.uploads[0].body.equals(image)).to.equal(true)
    })

    it('Should sign the requests with the given credentials', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      expect(aws.uploads[0].headers.authorization)
        .to.include('anAccessKeyId/')
        .and.to.include('/eu-west-1/s3/')
    })

    it('Should upload the files of the subfolders', async () => {
      const folder = createFolder({'a/b/c.js': '', 'a/d.js': ''})

      await s3FolderUpload(folder, credentials, {useFoldersForFileTypes: false})

      expect(aws.keys).to.deep.equal(['a/b/c.js', 'a/d.js'])
    })

    it('Should not upload hidden files', async () => {
      const folder = createFolder({'.env': 'SECRET=1', 'app.js': ''})

      await s3FolderUpload(folder, credentials)

      expect(aws.keys).to.deep.equal(['js/app.js'])
    })

    it('Should upload the `statics` folder by default', async () => {
      const folder = createFolder({'app.js': ''})
      const cwd = process.cwd()
      process.chdir(path.dirname(folder))

      try {
        await s3FolderUpload(undefined, credentials)
      } finally {
        process.chdir(cwd)
      }

      expect(aws.keys).to.deep.equal(['js/app.js'])
    })

    it('Should upload at most 5 files at the same time', async () => {
      const files = {}
      for (let i = 0; i < 12; i++) files[`${i}.js`] = ''
      aws.delayResponses(20)

      await s3FolderUpload(createFolder(files), credentials)

      expect(aws.uploads).to.have.lengthOf(12)
      expect(aws.maxInFlight).to.equal(5)
    })

    it('Should upload folders with parentheses (#24)', async () => {
      const folder = createFolder({'app.js': ''}, 'statics(copy)')

      await s3FolderUpload(folder, credentials)

      expect(aws.keys).to.deep.equal(['js/app.js'])
    })

    it('Should accept a pattern, with the full path of the files', async () => {
      const folder = createFolder({'css/app.css': '', 'js/app.js': ''})

      await s3FolderUpload(path.join(folder, 'j*'), credentials, {
        useFoldersForFileTypes: false
      })

      expect(aws.keys).to.deep.equal([`${folder}/js/app.js`])
    })

    it('Should warn, but not fail, if the folder does not exist', async () => {
      const folder = path.join(createFolder(), 'missing')

      await s3FolderUpload(folder, credentials)

      expect(aws.uploads).to.deep.equal([])
      expect(console.error.lastCall.args[1]).to.include(folder)
      expect(process.exit.called).to.equal(false)
    })
  })

  describe('keys', () => {
    const files = {
      'app.css': '',
      'app.js': '',
      'data.json': '',
      'font.woff2': '',
      'index.html': '',
      'logo.svg': '',
      'sub/photo.webp': '',
      LICENSE: ''
    }

    it('Should group the files by type by default', async () => {
      await s3FolderUpload(createFolder(files), credentials)

      expect(aws.keys).to.deep.equal([
        'css/app.css',
        'font/font.woff2',
        'html/index.html',
        'img/logo.svg',
        'img/sub/photo.webp',
        'js/app.js',
        'json/data.json',
        'other/LICENSE'
      ])
    })

    it('Should keep the paths without `useFoldersForFileTypes`', async () => {
      await s3FolderUpload(createFolder(files), credentials, {
        useFoldersForFileTypes: false
      })

      expect(aws.keys).to.deep.equal(Object.keys(files).sort())
    })

    it('Should upload to `uploadFolder`', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {uploadFolder: 'v1/web'})

      expect(aws.keys).to.deep.equal(['v1/web/js/app.js'])
    })
  })

  describe('headers', () => {
    const headersOf = key => aws.uploads.find(file => file.key === key).headers

    it('Should send the default headers', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      expect(headersOf('js/app.js')).to.include({
        'cache-control': 'public, max-age=31536000',
        'content-type': 'application/javascript',
        'x-amz-acl': 'public-read'
      })
      expect(headersOf('js/app.js')).to.not.have.property('content-encoding')
    })

    it('Should use the type of the original file for compressed files', async () => {
      const folder = createFolder({'app.css.br': '', 'app.js.gz': ''})

      await s3FolderUpload(folder, credentials)

      expect(headersOf('css/app.css.br')).to.include({
        'content-encoding': 'br',
        'content-type': 'text/css'
      })
      expect(headersOf('js/app.js.gz')).to.include({
        'content-encoding': 'gzip',
        'content-type': 'application/javascript'
      })
    })

    it('Should use the given `ContentEncoding`', async () => {
      const folder = createFolder({'app.js': '', 'index.html': ''})

      await s3FolderUpload(folder, credentials, {}, undefined, {
        'app.js': {ContentEncoding: 'gzip'}
      })

      expect(headersOf('js/app.js')).to.include({
        'content-encoding': 'gzip',
        'content-type': 'application/javascript'
      })
      expect(headersOf('html/index.html')).to.not.have.property(
        'content-encoding'
      )
    })

    it('Should use the given `ACL`, `CacheControl` and `Expires`', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials, {
        ACL: 'private',
        CacheControl: 'no-cache',
        Expires: new Date('2030-01-01T00:00:00Z')
      })

      expect(headersOf('js/app.js')).to.include({
        'cache-control': 'no-cache',
        expires: 'Tue, 01 Jan 2030 00:00:00 GMT',
        'x-amz-acl': 'private'
      })
    })

    it('Should prefer the options of a file over the general ones', async () => {
      const folder = createFolder({'index.html': '', 'sub/app.js': ''})
      const options = {ACL: 'private', CacheControl: 'max-age=60'}
      const filesOptions = {
        'index.html': {CacheControl: 'no-cache'},
        'sub/app.js': {ACL: 'public-read'}
      }

      await s3FolderUpload(
        folder,
        credentials,
        options,
        undefined,
        filesOptions
      )

      expect(headersOf('html/index.html')).to.include({
        'cache-control': 'no-cache',
        'x-amz-acl': 'private'
      })
      expect(headersOf('js/sub/app.js')).to.include({
        'cache-control': 'max-age=60',
        'x-amz-acl': 'public-read'
      })
    })

    it('Should send the default ACL if it is undefined', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {ACL: undefined})

      expect(headersOf('js/app.js')['x-amz-acl']).to.equal('public-read')
    })

    it('Should not send an ACL with `none` (#26)', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {ACL: 'none'})

      expect(headersOf('js/app.js')).to.not.have.property('x-amz-acl')
    })

    knownBug('Should expire in the future by default', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      const expires = new Date(headersOf('js/app.js').expires)
      expect(expires.getTime()).to.be.above(Date.now())
    })
  })

  describe('CloudFront invalidation', () => {
    it('Should not create it by default', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      expect(aws.invalidations).to.deep.equal([])
    })

    it('Should create it when the files are uploaded', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {}, invalidation)

      expect(aws.uploads).to.have.lengthOf(1)
      expect(aws.invalidations).to.deep.equal([
        {distribution: 'aDistributionId', paths: ['/js/*']}
      ])
    })

    it('Should fail if it cannot be created', async () => {
      aws.failOn('cloudfront', {code: 'NoSuchDistribution', status: 404})

      const err = await rejection(
        s3FolderUpload(
          createFolder({'app.js': ''}),
          credentials,
          {},
          invalidation
        )
      )

      expect(err.code).to.equal('NoSuchDistribution')
      expect(process.exit.calledWith(1)).to.equal(true)
    })
  })

  describe('upload errors', () => {
    it('Should fail with the error of S3 and not invalidate', async () => {
      aws.failOn('s3', {code: 'AccessDenied'})

      const err = await rejection(
        s3FolderUpload(
          createFolder({'app.js': ''}),
          credentials,
          {},
          invalidation
        )
      )

      expect(err.code).to.equal('AccessDenied')
      expect(process.exit.calledWith(1)).to.equal(true)
      expect(aws.invalidations).to.deep.equal([])
    })
  })
})
