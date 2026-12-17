import {spawn} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it
} from 'bun:test'

import {createFolder, removeFolders} from './support/create-folder.js'
import {createFakeAws} from './support/fake-aws.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const BIN = path.join(ROOT, 'bin/s3-folder-upload.js')
const FAKE_AWS = new URL('support/fake-aws.js', import.meta.url).href
// The tests run in Bun, and the command in Node, as for who installs it
const NODE = process.env.NODE_BINARY || Bun.which('node')

const credentials = {
  accessKeyId: 'anAccessKeyId',
  bucket: 'a-bucket',
  region: 'eu-west-1',
  secretAccessKey: 'aSecretAccessKey'
}
const credentialsArgs = Object.keys(credentials).map(
  key => `--${key}=${credentials[key]}`
)

describe('CLI', () => {
  const aws = createFakeAws()
  // The folder where the command runs. It has a `statics` folder.
  let cwd

  /** Runs Node, only with the given environment variables. */
  const runNode = (args, env = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(NODE, ['--import', FAKE_AWS, ...args], {
        cwd,
        // Without `HOME`, it would read the profiles of who runs the tests
        env: {FAKE_AWS_PORT: aws.port, HOME: cwd, ...env}
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', data => (stdout += data))
      child.stderr.on('data', data => (stderr += data))
      child.on('error', reject)
      child.on('close', code => resolve({code, stdout, stderr}))
    })

  const run = (args, env) => runNode([BIN, ...args], env)

  const saveCredentials = file =>
    fs.writeFileSync(path.join(cwd, file), JSON.stringify(credentials))

  beforeAll(() => aws.start())
  afterAll(() => aws.stop())

  beforeEach(() => {
    aws.reset()
    cwd = path.dirname(createFolder({'app.js': 'alert(1)', 'app.css': 'a{}'}))
  })
  afterEach(removeFolders)

  it('Should upload the folder and print the URLs', async () => {
    const {code, stdout, stderr} = await run(['statics', ...credentialsArgs])

    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect(aws.keys).toEqual(['app.css', 'app.js'])
    expect(stdout).toContain(
      `https://a-bucket.s3.eu-west-1.amazonaws.com/app.css`
    )
    expect(stdout).toContain(
      `https://a-bucket.s3.eu-west-1.amazonaws.com/app.js`
    )
  })

  it('Should upload several folders', async () => {
    fs.mkdirSync(path.join(cwd, 'docs'))
    fs.writeFileSync(path.join(cwd, 'docs/index.html'), '')

    const {code} = await run(['statics', 'docs', ...credentialsArgs])

    expect(code).toBe(0)
    expect(aws.keys).toEqual(['app.css', 'app.js', 'index.html'])
  })

  it('Should accept the options', async () => {
    const {code} = await run([
      'statics',
      ...credentialsArgs,
      '--useFoldersForFileTypes',
      '--uploadFolder=v1'
    ])

    expect(code).toBe(0)
    expect(aws.keys).toEqual(['v1/css/app.css', 'v1/js/app.js'])
  })

  it('Should upload the files as public by default', async () => {
    await run(['statics', ...credentialsArgs])

    expect(aws.uploads[0].headers['x-amz-acl']).toBe('public-read')
  })

  it('Should accept other ACL', async () => {
    const {code} = await run(['statics', ...credentialsArgs, '--ACL=private'])

    expect(code).toBe(0)
    expect(aws.uploads[0].headers['x-amz-acl']).toBe('private')
  })

  it('Should send no ACL with `--ACL=none`', async () => {
    const {code} = await run(['statics', ...credentialsArgs, '--ACL=none'])

    expect(code).toBe(0)
    expect(aws.uploads).toHaveLength(2)
    expect(aws.uploads[0].headers).not.toHaveProperty('x-amz-acl')
  })

  it('Should exclude files and folders', async () => {
    fs.mkdirSync(path.join(cwd, 'statics/fonts'))
    fs.writeFileSync(path.join(cwd, 'statics/fonts/a.woff2'), '')

    const one = await run(['statics', ...credentialsArgs, '--exclude=fonts'])
    expect(one.code).toBe(0)
    expect(aws.keys).toEqual(['app.css', 'app.js'])

    aws.reset()
    const several = await run([
      'statics',
      ...credentialsArgs,
      '--exclude=fonts',
      '--exclude=*.css'
    ])
    expect(several.code).toBe(0)
    expect(aws.keys).toEqual(['app.js'])
  })

  it.skipIf(process.platform !== 'win32')(
    'Should accept the paths of Windows (#17)',
    async () => {
      fs.mkdirSync(path.join(cwd, 'statics/js'))
      fs.writeFileSync(path.join(cwd, 'statics/js/a.js'), '')

      for (const folder of [
        'statics',
        '.\\statics',
        '.\\statics\\',
        './statics',
        path.join(cwd, 'statics')
      ]) {
        aws.reset()
        const {code} = await run([folder, ...credentialsArgs])

        expect(code).toBe(0)
        expect(aws.keys).toEqual(['app.css', 'app.js', 'js/a.js'])
      }
    }
  )

  it('Should create a CloudFront invalidation', async () => {
    const {code} = await run([
      'statics',
      ...credentialsArgs,
      '--awsDistributionId=aDistributionId',
      '--awsInvalidationPath=/*'
    ])

    expect(code).toBe(0)
    expect(aws.invalidations).toEqual([
      {distribution: 'aDistributionId', paths: ['/*']}
    ])
  })

  describe('credentials', () => {
    it('Should read `aws-credentials.json` from the current folder', async () => {
      saveCredentials('aws-credentials.json')

      const {code} = await run(['statics'])

      expect(code).toBe(0)
      expect(aws.uploads).toHaveLength(2)
    })

    it('Should read the file of `AWS_CREDENTIALS_PATH`', async () => {
      saveCredentials('production.json')

      const {code} = await run(['statics'], {
        AWS_CREDENTIALS_PATH: path.join(cwd, 'production.json')
      })

      expect(code).toBe(0)
      expect(aws.uploads).toHaveLength(2)
    })

    it('Should resolve `AWS_CREDENTIALS_PATH` from the current folder', async () => {
      saveCredentials('production.json')

      for (const file of ['production.json', './production.json']) {
        const {code} = await run(['statics'], {AWS_CREDENTIALS_PATH: file})

        expect(code).toBe(0)
      }
    })

    it('Should accept a JavaScript file', async () => {
      fs.writeFileSync(
        path.join(cwd, 'credentials.cjs'),
        `module.exports = ${JSON.stringify(credentials)}`
      )

      const {code} = await run(['statics'], {
        AWS_CREDENTIALS_PATH: 'credentials.cjs'
      })

      expect(code).toBe(0)
    })

    it('Should find them with `useIAMRoleCredentials`', async () => {
      const {code} = await run(
        [
          'statics',
          '--useIAMRoleCredentials',
          '--bucket=a-bucket',
          '--region=eu-west-1'
        ],
        {AWS_ACCESS_KEY_ID: 'fromTheEnv', AWS_SECRET_ACCESS_KEY: 'aSecret'}
      )

      expect(code).toBe(0)
      expect(aws.uploads).toHaveLength(2)
      expect(aws.uploads[0].headers.authorization).toContain('fromTheEnv/')
    })

    it('Should say why it did not find them', async () => {
      fs.mkdirSync(path.join(cwd, '.aws'))
      fs.writeFileSync(
        path.join(cwd, '.aws/config'),
        '[default]\nrole_arn = aRole\nsource_profile = missing'
      )

      const {code, stderr} = await run(
        [
          'statics',
          '--useIAMRoleCredentials',
          '--bucket=a-bucket',
          '--region=eu-west-1'
        ],
        {AWS_EC2_METADATA_DISABLED: 'true'}
      )

      expect(code).toBe(1)
      expect(stderr).toContain('No AWS credentials were found')
      expect(stderr).toContain('The `source_profile` of default')
      expect(aws.uploads).toEqual([])
    })

    it('Should fail without credentials', async () => {
      const {code, stderr} = await run(['statics'])

      expect(code).toBe(1)
      expect(stderr).toContain('Invalid credentials')
      expect(aws.uploads).toEqual([])
    })
  })

  describe('errors', () => {
    it('Should fail without a folder', async () => {
      const {code, stderr} = await run(credentialsArgs)

      expect(code).toBe(1)
      expect(stderr).toContain('No directory to upload is defined')
    })

    it('Should fail if S3 rejects a file', async () => {
      aws.failOn('s3', {code: 'AccessDenied'})

      const {code, stderr} = await run(['statics', ...credentialsArgs])

      expect(code).toBe(1)
      expect(stderr).toContain('AccessDenied')
    })
  })

  describe('library', () => {
    const script = `s3FolderUpload('statics', ${JSON.stringify(credentials)})
      .then(() => console.log('uploaded'))`

    it('Should work with `require`', async () => {
      const {stdout, stderr} = await runNode([
        '--input-type=commonjs',
        '--eval',
        `const s3FolderUpload = require(${JSON.stringify(ROOT)}); ${script}`
      ])

      expect(stderr).toBe('')
      expect(stdout).toContain('uploaded')
      expect(aws.keys).toEqual(['css/app.css', 'js/app.js'])
    })

    it('Should work with `import`', async () => {
      const url = pathToFileURL(path.join(ROOT, 'index.js')).href

      const {stdout, stderr} = await runNode([
        '--input-type=module',
        '--eval',
        `import s3FolderUpload from '${url}'; ${script}`
      ])

      expect(stderr).toBe('')
      expect(stdout).toContain('uploaded')
      expect(aws.keys).toEqual(['css/app.css', 'js/app.js'])
    })
  })
})
