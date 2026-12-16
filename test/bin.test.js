const {spawn} = require('child_process')
const fs = require('fs')
const path = require('path')
const {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it
} = require('bun:test')

const {createFakeAws} = require('./support/fake-aws')
const {createFolder, removeFolders} = require('./support/create-folder')

const BIN = path.resolve(__dirname, '../bin/s3-folder-upload.js')
const FAKE_AWS = path.resolve(__dirname, 'support/fake-aws.js')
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

  /** Runs the command, only with the given environment variables. */
  const run = (args, env = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(NODE, ['--require', FAKE_AWS, BIN, ...args], {
        cwd,
        env: Object.assign({FAKE_AWS_ENDPOINT: aws.endpoint}, env)
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', data => (stdout += data))
      child.stderr.on('data', data => (stderr += data))
      child.on('error', reject)
      child.on('close', code => resolve({code, stdout, stderr}))
    })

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
    expect(stdout).toContain(`${aws.endpoint}/a-bucket/app.css`)
    expect(stdout).toContain(`${aws.endpoint}/a-bucket/app.js`)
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

    it.failing(
      'Should resolve `AWS_CREDENTIALS_PATH` from the current folder',
      async () => {
        saveCredentials('production.json')

        const {code} = await run(['statics'], {
          AWS_CREDENTIALS_PATH: './production.json'
        })

        expect(code).toBe(0)
      }
    )

    it('Should leave them to the SDK with `useIAMRoleCredentials`', async () => {
      const {code} = await run(
        [
          'statics',
          '--useIAMRoleCredentials',
          '--bucket=a-bucket',
          '--region=eu-west-1'
        ],
        {AWS_ACCESS_KEY_ID: 'fromTheSdk', AWS_SECRET_ACCESS_KEY: 'aSecret'}
      )

      expect(code).toBe(0)
      expect(aws.uploads).toHaveLength(2)
      expect(aws.uploads[0].headers.authorization).toContain('fromTheSdk/')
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
})
