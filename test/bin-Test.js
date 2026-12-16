const {spawn} = require('child_process')
const fs = require('fs')
const path = require('path')
const expect = require('chai').expect

const {createFakeAws} = require('./support/fake-aws')
const {createFolder, removeFolders} = require('./support/create-folder')
const knownBug = require('./support/known-bug')

const BIN = path.resolve(__dirname, '../bin/s3-folder-upload.js')
const FAKE_AWS = path.resolve(__dirname, 'support/fake-aws.js')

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
      const child = spawn(
        process.execPath,
        ['--require', FAKE_AWS, BIN, ...args],
        {cwd, env: Object.assign({FAKE_AWS_ENDPOINT: aws.endpoint}, env)}
      )
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', data => (stdout += data))
      child.stderr.on('data', data => (stderr += data))
      child.on('error', reject)
      child.on('close', code => resolve({code, stdout, stderr}))
    })

  const saveCredentials = file =>
    fs.writeFileSync(path.join(cwd, file), JSON.stringify(credentials))

  before(() => aws.start())
  after(() => aws.stop())

  beforeEach(() => {
    aws.reset()
    cwd = path.dirname(createFolder({'app.js': 'alert(1)', 'app.css': 'a{}'}))
  })
  afterEach(removeFolders)

  it('Should upload the folder and print the URLs', async () => {
    const {code, stdout, stderr} = await run(['statics', ...credentialsArgs])

    expect(stderr).to.equal('')
    expect(code).to.equal(0)
    expect(aws.keys).to.deep.equal(['app.css', 'app.js'])
    expect(stdout)
      .to.include(`${aws.endpoint}/a-bucket/app.css`)
      .and.to.include(`${aws.endpoint}/a-bucket/app.js`)
  })

  it('Should upload several folders', async () => {
    fs.mkdirSync(path.join(cwd, 'docs'))
    fs.writeFileSync(path.join(cwd, 'docs/index.html'), '')

    const {code} = await run(['statics', 'docs', ...credentialsArgs])

    expect(code).to.equal(0)
    expect(aws.keys).to.deep.equal(['app.css', 'app.js', 'index.html'])
  })

  it('Should accept the options', async () => {
    const {code} = await run([
      'statics',
      ...credentialsArgs,
      '--useFoldersForFileTypes',
      '--uploadFolder=v1'
    ])

    expect(code).to.equal(0)
    expect(aws.keys).to.deep.equal(['v1/css/app.css', 'v1/js/app.js'])
  })

  it('Should create a CloudFront invalidation', async () => {
    const {code} = await run([
      'statics',
      ...credentialsArgs,
      '--awsDistributionId=aDistributionId',
      '--awsInvalidationPath=/*'
    ])

    expect(code).to.equal(0)
    expect(aws.invalidations).to.deep.equal([
      {distribution: 'aDistributionId', paths: ['/*']}
    ])
  })

  knownBug('Should group the files by type by default', async () => {
    await run(['statics', ...credentialsArgs])

    expect(aws.keys).to.deep.equal(['css/app.css', 'js/app.js'])
  })

  describe('credentials', () => {
    it('Should read `aws-credentials.json` from the current folder', async () => {
      saveCredentials('aws-credentials.json')

      const {code} = await run(['statics'])

      expect(code).to.equal(0)
      expect(aws.uploads).to.have.lengthOf(2)
    })

    it('Should read the file of `AWS_CREDENTIALS_PATH`', async () => {
      saveCredentials('production.json')

      const {code} = await run(['statics'], {
        AWS_CREDENTIALS_PATH: path.join(cwd, 'production.json')
      })

      expect(code).to.equal(0)
      expect(aws.uploads).to.have.lengthOf(2)
    })

    knownBug(
      'Should resolve `AWS_CREDENTIALS_PATH` from the current folder',
      async () => {
        saveCredentials('production.json')

        const {code} = await run(['statics'], {
          AWS_CREDENTIALS_PATH: './production.json'
        })

        expect(code).to.equal(0)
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

      expect(code).to.equal(0)
      expect(aws.uploads).to.have.lengthOf(2)
      expect(aws.uploads[0].headers.authorization).to.include('fromTheSdk/')
    })

    it('Should fail without credentials', async () => {
      const {code, stderr} = await run(['statics'])

      expect(code).to.equal(1)
      expect(stderr).to.include('Invalid credentials')
      expect(aws.uploads).to.deep.equal([])
    })
  })

  describe('errors', () => {
    it('Should fail without a folder', async () => {
      const {code, stderr} = await run(credentialsArgs)

      expect(code).to.equal(1)
      expect(stderr).to.include('No directory to upload is defined')
    })

    it('Should fail if S3 rejects a file', async () => {
      aws.failOn('s3', {code: 'AccessDenied'})

      const {code, stderr} = await run(['statics', ...credentialsArgs])

      expect(code).to.equal(1)
      expect(stderr).to.include('AccessDenied')
    })
  })
})
