import fs from 'node:fs'
import path from 'node:path'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  spyOn
} from 'bun:test'

import s3FolderUpload from '../index.js'
import {createFolder, removeFolders} from './support/create-folder.js'
import {createFakeAws, redirectAws, restoreAws} from './support/fake-aws.js'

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

  beforeAll(async () => {
    await aws.start()
    redirectAws(aws.port)
  })
  afterAll(() => {
    restoreAws()
    return aws.stop()
  })

  beforeEach(() => {
    aws.reset()
    // A failed upload ends the process, also when it is used as a library
    spyOn(process, 'exit').mockImplementation(() => {})
  })
  afterEach(() => {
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
      uploads.sort((a, b) => a.key.localeCompare(b.key))
      expect(uploads).toEqual([
        {bucket: 'a-bucket', key: 'css/app.css', body: 'a{}'},
        {bucket: 'a-bucket', key: 'js/app.js', body: 'alert(1)'}
      ])
      expect(process.exit).not.toHaveBeenCalled()
    })

    it('Should not alter binary files', async () => {
      const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0a])

      await s3FolderUpload(createFolder({'logo.png': image}), credentials)

      expect(aws.uploads[0].body.equals(image)).toBe(true)
    })

    it('Should sign the requests with the given credentials', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      const {authorization} = aws.uploads[0].headers
      expect(authorization).toContain('anAccessKeyId/')
      expect(authorization).toContain('/eu-west-1/s3/')
    })

    it('Should upload the files of the subfolders', async () => {
      const folder = createFolder({'a/b/c.js': '', 'a/d.js': ''})

      await s3FolderUpload(folder, credentials, {useFoldersForFileTypes: false})

      expect(aws.keys).toEqual(['a/b/c.js', 'a/d.js'])
    })

    it('Should not upload hidden files', async () => {
      const folder = createFolder({'.env': 'SECRET=1', 'app.js': ''})

      await s3FolderUpload(folder, credentials)

      expect(aws.keys).toEqual(['js/app.js'])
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

      expect(aws.keys).toEqual(['js/app.js'])
    })

    it('Should upload at most 5 files at the same time', async () => {
      const files = {}
      for (let i = 0; i < 12; i++) files[`${i}.js`] = ''
      aws.delayResponses(20)

      await s3FolderUpload(createFolder(files), credentials)

      expect(aws.uploads).toHaveLength(12)
      expect(aws.maxInFlight).toBe(5)
    })

    it.skipIf(process.platform === 'win32')(
      'Should follow the links, except the broken ones',
      async () => {
        const folder = createFolder({'app.js': ''})
        const other = createFolder({'lib/a.js': ''})
        fs.symlinkSync(other, path.join(folder, 'other'))
        fs.symlinkSync(
          path.join(other, 'lib/a.js'),
          path.join(folder, 'link.js')
        )
        fs.symlinkSync('missing', path.join(folder, 'broken.js'))

        await s3FolderUpload(folder, credentials, {
          useFoldersForFileTypes: false
        })

        expect(aws.keys).toEqual(['app.js', 'link.js', 'other/lib/a.js'])
      }
    )

    it('Should upload folders with parentheses (#24)', async () => {
      const folder = createFolder({'app.js': ''}, 'statics(copy)')

      await s3FolderUpload(folder, credentials)

      expect(aws.keys).toEqual(['js/app.js'])
    })

    it('Should accept a pattern, with the full path of the files', async () => {
      const folder = createFolder({'css/app.css': '', 'js/app.js': ''})

      await s3FolderUpload(path.join(folder, 'j*'), credentials, {
        useFoldersForFileTypes: false
      })

      // In Windows too, the keys have slashes
      expect(aws.keys).toEqual([
        `${folder.split(path.sep).join('/')}/js/app.js`
      ])
    })

    it('Should fail if it is a file', async () => {
      const folder = createFolder({'app.js': ''})

      const err = await rejection(
        s3FolderUpload(path.join(folder, 'app.js'), credentials)
      )

      expect(err.message).toContain('Cannot read directory')
      expect(process.exit).toHaveBeenCalledWith(1)
    })

    it('Should warn, but not fail, if the folder does not exist', async () => {
      const folder = path.join(createFolder(), 'missing')

      await s3FolderUpload(folder, credentials)

      expect(aws.uploads).toEqual([])
      expect(console.error.mock.lastCall[1]).toContain(folder)
      expect(process.exit).not.toHaveBeenCalled()
    })
  })

  describe('exclude (#25)', () => {
    const upload = (files, exclude) =>
      s3FolderUpload(createFolder(files), credentials, {
        exclude,
        useFoldersForFileTypes: false
      })

    it('Should not upload the given files and folders', async () => {
      const files = {
        'app.js': '',
        'fonts/a.woff2': '',
        'fonts/old/b.woff2': '',
        'index.html': ''
      }

      await upload(files, ['app.js', 'fonts'])

      expect(aws.keys).toEqual(['index.html'])
    })

    it('Should accept only one, as a string', async () => {
      await upload({'app.js': '', 'index.html': ''}, 'app.js')

      expect(aws.keys).toEqual(['index.html'])
    })

    it('Should read them from the folder to upload', async () => {
      const files = {
        'app.js': '',
        'app.json': '',
        'fonts-v2/a.woff2': '',
        'lib/app.js': '',
        'lib/fonts/a.woff2': ''
      }

      await upload(files, ['app.js', 'fonts'])

      expect(aws.keys).toEqual([
        'app.json',
        'fonts-v2/a.woff2',
        'lib/app.js',
        'lib/fonts/a.woff2'
      ])
    })

    it('Should accept patterns', async () => {
      const files = {
        'app.js': '',
        'app.js.map': '',
        'lib/a.js': '',
        'lib/a.js.map': '',
        'lib/test/a.js': ''
      }

      await upload(files, ['**/*.map', '**/test'])

      expect(aws.keys).toEqual(['app.js', 'lib/a.js'])
    })

    it('Should accept paths that start with `./` or end with `/`', async () => {
      const files = {'app.js': '', 'fonts/a.woff2': '', 'index.html': ''}

      await upload(files, ['./app.js', './fonts/'])

      expect(aws.keys).toEqual(['index.html'])
    })

    it('Should accept names with special characters', async () => {
      const files = {
        '(old)/a.js': '',
        '[id].html': '',
        'i.html': '',
        'index.html': ''
      }

      await upload(files, ['(old)', '[id].html'])

      expect(aws.keys).toEqual(['i.html', 'index.html'])
    })

    it('Should upload everything without paths to exclude', async () => {
      for (const exclude of [undefined, null, '', [], ['']]) {
        aws.reset()
        await upload({'app.js': '', 'lib/a.js': ''}, exclude)
        expect(aws.keys).toEqual(['app.js', 'lib/a.js'])
      }
    })

    it('Should not depend on the folder where the process runs', async () => {
      const cwd = process.cwd()
      // Here `docs` is a folder, and in the folder to upload it is a file
      process.chdir(createFolder({'docs/index.html': ''}))

      try {
        await upload({docs: '', 'index.html': ''}, ['docs'])
      } finally {
        process.chdir(cwd)
      }

      expect(aws.keys).toEqual(['index.html'])
    })

    it('Should work when the folder is a pattern', async () => {
      const folder = createFolder({'js/a.js': '', 'js/a.js.map': ''})

      await s3FolderUpload(path.join(folder, 'j*'), credentials, {
        exclude: '**/*.map'
      })

      expect(aws.uploads).toHaveLength(1)
      expect(aws.keys[0]).toEndWith('js/a.js')
    })

    it.skipIf(process.platform !== 'win32')(
      'Should accept the backslashes of Windows',
      async () => {
        await upload({'assets/fonts/a.woff2': '', 'index.html': ''}, [
          'assets\\fonts'
        ])

        expect(aws.keys).toEqual(['index.html'])
      }
    )
  })

  describe('credentials', () => {
    it('Should throw, instead of rejecting, if they are not valid', () => {
      const folder = createFolder()

      expect(() => s3FolderUpload(folder, {bucket: 'a-bucket'})).toThrow(
        'Invalid credentials'
      )
      expect(() =>
        s3FolderUpload(
          folder,
          {bucket: 'a-bucket'},
          {useIAMRoleCredentials: true}
        )
      ).toThrow('Invalid credentials')
    })

    it('Should send the session token', async () => {
      await s3FolderUpload(
        createFolder({'app.js': ''}),
        {...credentials, sessionToken: 'aSessionToken'},
        {},
        invalidation
      )

      expect(
        aws.requests.map(({headers}) => headers['x-amz-security-token'])
      ).toEqual(['aSessionToken', 'aSessionToken'])
    })

    it('Should accept the endpoint of other services', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), {
        ...credentials,
        endpoint: aws.endpoint,
        s3ForcePathStyle: true
      })

      expect(aws.requests[0].path).toBe('/a-bucket/js/app.js')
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

      expect(aws.keys).toEqual([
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

      expect(aws.keys).toEqual(Object.keys(files).sort())
    })

    it('Should upload to `uploadFolder`', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {uploadFolder: 'v1/web'})

      expect(aws.keys).toEqual(['v1/web/js/app.js'])
    })
  })

  describe('headers', () => {
    const headersOf = key => aws.uploads.find(file => file.key === key).headers

    it('Should send the default headers', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      expect(headersOf('js/app.js')).toMatchObject({
        'cache-control': 'public, max-age=31536000',
        'content-type': 'application/javascript',
        'x-amz-acl': 'public-read'
      })
      expect(headersOf('js/app.js')).not.toHaveProperty('content-encoding')
    })

    it('Should use the type of the original file for compressed files', async () => {
      const folder = createFolder({'app.css.br': '', 'app.js.gz': ''})

      await s3FolderUpload(folder, credentials)

      expect(headersOf('css/app.css.br')).toMatchObject({
        'content-encoding': 'br',
        'content-type': 'text/css'
      })
      expect(headersOf('js/app.js.gz')).toMatchObject({
        'content-encoding': 'gzip',
        'content-type': 'application/javascript'
      })
    })

    it('Should use the given `ContentEncoding`', async () => {
      const folder = createFolder({'app.js': '', 'index.html': ''})

      await s3FolderUpload(folder, credentials, {}, undefined, {
        'app.js': {ContentEncoding: 'gzip'}
      })

      expect(headersOf('js/app.js')).toMatchObject({
        'content-encoding': 'gzip',
        'content-type': 'application/javascript'
      })
      expect(headersOf('html/index.html')).not.toHaveProperty(
        'content-encoding'
      )
    })

    it('Should use the given `ACL`, `CacheControl` and `Expires`', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials, {
        ACL: 'private',
        CacheControl: 'no-cache',
        Expires: new Date('2030-01-01T00:00:00Z')
      })

      expect(headersOf('js/app.js')).toMatchObject({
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

      expect(headersOf('html/index.html')).toMatchObject({
        'cache-control': 'no-cache',
        'x-amz-acl': 'private'
      })
      expect(headersOf('js/sub/app.js')).toMatchObject({
        'cache-control': 'max-age=60',
        'x-amz-acl': 'public-read'
      })
    })

    it('Should send the default ACL if it is undefined', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {ACL: undefined})

      expect(headersOf('js/app.js')['x-amz-acl']).toBe('public-read')
    })

    it('Should not send an ACL with `none` (#26)', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {ACL: 'none'})

      expect(headersOf('js/app.js')).not.toHaveProperty('x-amz-acl')
    })

    it('Should accept `Expires` as a date, a text or the seconds', async () => {
      const files = {'date.js': '', 'seconds.js': '', 'text.js': ''}
      const date = new Date('2030-01-01T00:00:00Z')

      await s3FolderUpload(createFolder(files), credentials, {}, undefined, {
        'date.js': {Expires: date},
        'seconds.js': {Expires: date.getTime() / 1000},
        'text.js': {Expires: '2030-01-01T00:00:00Z'}
      })

      for (const key of aws.keys) {
        expect(headersOf(key).expires).toBe('Tue, 01 Jan 2030 00:00:00 GMT')
      }
    })

    it('Should fail if `Expires` is not a date', async () => {
      const err = await rejection(
        s3FolderUpload(createFolder({'app.js': ''}), credentials, {
          Expires: 'tomorrow'
        })
      )

      expect(err.message).toContain('tomorrow')
      expect(aws.uploads).toEqual([])
    })

    it.failing('Should expire in the future by default', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      const expires = new Date(headersOf('js/app.js').expires)
      expect(expires.getTime()).toBeGreaterThan(Date.now())
    })
  })

  describe('CloudFront invalidation', () => {
    it('Should not create it by default', async () => {
      await s3FolderUpload(createFolder({'app.js': ''}), credentials)

      expect(aws.invalidations).toEqual([])
    })

    it('Should create it when the files are uploaded', async () => {
      const folder = createFolder({'app.js': ''})

      await s3FolderUpload(folder, credentials, {}, invalidation)

      expect(aws.uploads).toHaveLength(1)
      expect(aws.invalidations).toEqual([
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

      expect(err.code).toBe('NoSuchDistribution')
      expect(process.exit).toHaveBeenCalledWith(1)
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

      expect(err.code).toBe('AccessDenied')
      expect(process.exit).toHaveBeenCalledWith(1)
      expect(aws.invalidations).toEqual([])
    })
  })
})
