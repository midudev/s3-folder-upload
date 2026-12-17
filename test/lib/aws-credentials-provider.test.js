import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it
} from 'bun:test'

import {createCredentialsProvider} from '../../lib/aws-credentials-provider.js'
import {createFolder, removeFolders} from '../support/create-folder.js'
import {createFakeAws, redirectAws, restoreAws} from '../support/fake-aws.js'

const HOUR = 3_600_000
const inAnHour = () => new Date(Date.now() + HOUR).toISOString()
const sha1 = text => crypto.createHash('sha1').update(text).digest('hex')

describe('Credentials provider', () => {
  const aws = createFakeAws()

  /** Finds the credentials with those files in the home, and those environment variables. */
  const find = (files = {}, env = {}) =>
    createCredentialsProvider({
      region: 'eu-west-1',
      env: {
        AWS_EC2_METADATA_DISABLED: 'true',
        HOME: createFolder(files),
        PATH: process.env.PATH,
        ...env
      }
    })()

  const remoteCredentials = (id, expiration = inAnHour()) => ({
    body: JSON.stringify({
      AccessKeyId: id,
      SecretAccessKey: 'aSecret',
      Token: 'aToken',
      Expiration: expiration
    })
  })
  /** Each role has its own credentials: `arn:a` gets the key `KEY-arn:a`. */
  const answerAsSts = ({service, body}) => {
    if (service !== 'sts') return
    const role = new URLSearchParams(body.toString()).get('RoleArn')
    return {
      body: `<Credentials><AccessKeyId>KEY-${role}</AccessKeyId><SecretAccessKey>aSecret</SecretAccessKey><SessionToken>aToken</SessionToken><Expiration>${inAnHour()}</Expiration></Credentials>`
    }
  }
  const paramsOf = ({body}) =>
    Object.fromEntries(new URLSearchParams(body.toString()))

  beforeAll(async () => {
    await aws.start()
    redirectAws(aws.port)
  })
  afterAll(() => {
    restoreAws()
    return aws.stop()
  })
  beforeEach(() => aws.reset())
  afterEach(removeFolders)

  describe('environment variables', () => {
    it('Should be the first ones', async () => {
      const credentials = await find(
        {
          '.aws/credentials':
            '[default]\naws_access_key_id=a\naws_secret_access_key=b'
        },
        {
          AWS_ACCESS_KEY_ID: 'anId',
          AWS_SECRET_ACCESS_KEY: 'aSecret',
          AWS_SESSION_TOKEN: 'aToken'
        }
      )

      expect(credentials).toEqual({
        accessKeyId: 'anId',
        secretAccessKey: 'aSecret',
        sessionToken: 'aToken'
      })
    })
  })

  describe('profiles', () => {
    const CREDENTIALS = `
# A comment
[default]
aws_access_key_id = defaultId ; other comment
aws_secret_access_key = a=b/+
[work]\r
aws_access_key_id=workId\r
aws_secret_access_key=aSecret\r
aws_session_token=aToken
`

    it('Should read the default one', async () => {
      expect(await find({'.aws/credentials': CREDENTIALS})).toMatchObject({
        accessKeyId: 'defaultId',
        secretAccessKey: 'a=b/+'
      })
    })

    it('Should read the one of `AWS_PROFILE`', async () => {
      const credentials = await find(
        {'.aws/credentials': CREDENTIALS},
        {AWS_PROFILE: 'work'}
      )

      expect(credentials).toEqual({
        accessKeyId: 'workId',
        secretAccessKey: 'aSecret',
        sessionToken: 'aToken'
      })
    })

    it('Should read them from `config`, and from other files', async () => {
      const config =
        '[profile dev]\naws_access_key_id=devId\naws_secret_access_key=b'
      const folder = createFolder({'my-config': config})

      const found = await Promise.all([
        find({'.aws/config': config}, {AWS_PROFILE: 'dev'}),
        find(
          {},
          {AWS_CONFIG_FILE: path.join(folder, 'my-config'), AWS_PROFILE: 'dev'}
        )
      ])

      expect(found.map(({accessKeyId}) => accessKeyId)).toEqual([
        'devId',
        'devId'
      ])
    })

    it('Should prefer the keys of `credentials` over the role of `config`', async () => {
      aws.respondWith(answerAsSts)
      const files = {
        '.aws/credentials': CREDENTIALS,
        '.aws/config': '[default]\nrole_arn=arn:a\nsource_profile=work'
      }

      expect((await find(files)).accessKeyId).toBe('defaultId')
      expect((await find(files, {AWS_SDK_LOAD_CONFIG: '1'})).accessKeyId).toBe(
        'KEY-arn:a'
      )
    })

    it('Should not change other objects with a section named `__proto__`', async () => {
      const keys = 'aws_access_key_id=a\naws_secret_access_key=b'

      await find({
        '.aws/credentials': `[__proto__]\n${keys}\n[default]\n${keys}`
      })

      expect({}.aws_access_key_id).toBeUndefined()
    })

    it('Should run the `credential_process`', async () => {
      const output = {
        Version: 1,
        AccessKeyId: 'processId',
        SecretAccessKey: 'aSecret'
      }
      const folder = createFolder({
        'print.js': `console.log(${JSON.stringify(JSON.stringify(output))})`
      })

      const credentials = await find({
        '.aws/config': `[default]\ncredential_process = node "${path.join(folder, 'print.js')}"`
      })

      expect(credentials.accessKeyId).toBe('processId')
    })
  })

  describe('roles', () => {
    const KEYS = 'aws_access_key_id=baseId\naws_secret_access_key=aSecret'

    beforeEach(() => aws.respondWith(answerAsSts))

    it('Should assume the role with the keys of the source', async () => {
      const credentials = await find(
        {
          '.aws/credentials': `[base]\n${KEYS}`,
          '.aws/config':
            '[profile dev]\nrole_arn=arn:a\nsource_profile=base\nrole_session_name=me\nexternal_id=anId\nduration_seconds=900'
        },
        {AWS_PROFILE: 'dev'}
      )

      expect(credentials).toMatchObject({
        accessKeyId: 'KEY-arn:a',
        secretAccessKey: 'aSecret',
        sessionToken: 'aToken'
      })
      expect(aws.requests).toHaveLength(1)
      expect(aws.requests[0].host).toBe('sts.amazonaws.com')
      expect(aws.requests[0].headers.authorization).toContain(
        'Credential=baseId/'
      )
      expect(paramsOf(aws.requests[0])).toEqual({
        Action: 'AssumeRole',
        DurationSeconds: '900',
        ExternalId: 'anId',
        RoleArn: 'arn:a',
        RoleSessionName: 'me',
        Version: '2011-06-15'
      })
    })

    it('Should assume the role of the source first', async () => {
      const credentials = await find({
        '.aws/credentials': `[base]\n${KEYS}\n[middle]\nrole_arn=arn:a\nsource_profile=base\n[default]\nrole_arn=arn:b\nsource_profile=middle`
      })

      expect(credentials.accessKeyId).toBe('KEY-arn:b')
      expect(aws.requests[1].headers.authorization).toContain(
        'Credential=KEY-arn:a/'
      )
    })

    it('Should accept a profile that is its own source', async () => {
      const credentials = await find({
        '.aws/credentials': `[default]\n${KEYS}\nrole_arn=arn:a\nsource_profile=default`
      })

      expect(credentials.accessKeyId).toBe('KEY-arn:a')
    })

    it('Should fail if the sources are a loop', async () => {
      const promise = find({
        '.aws/credentials':
          '[default]\nrole_arn=arn:a\nsource_profile=b\n[b]\nrole_arn=arn:b\nsource_profile=default'
      })

      await expect(promise).rejects.toThrow('is a loop')
    })

    it('Should assume the role of a web identity', async () => {
      const folder = createFolder({token: 'aWebToken\n'})
      const env = {
        AWS_ROLE_ARN: 'arn:a',
        AWS_WEB_IDENTITY_TOKEN_FILE: path.join(folder, 'token')
      }

      const credentials = await find({}, env)
      await find({}, {...env, AWS_STS_REGIONAL_ENDPOINTS: 'regional'})

      expect(credentials.accessKeyId).toBe('KEY-arn:a')
      expect(paramsOf(aws.requests[0])).toMatchObject({
        Action: 'AssumeRoleWithWebIdentity',
        WebIdentityToken: 'aWebToken'
      })
      expect(aws.requests[0].headers).not.toHaveProperty('authorization')
      expect(aws.requests.map(({host}) => host)).toEqual([
        'sts.amazonaws.com',
        'sts.eu-west-1.amazonaws.com'
      ])
    })
  })

  describe('SSO', () => {
    const CONFIG = `
[default]
sso_session = company
sso_account_id = 123
sso_role_name = Admin
[sso-session company]
sso_region = eu-west-3
sso_start_url = https://company.awsapps.com/start
`
    const CACHE = `.aws/sso/cache/${sha1('company')}.json`
    const answerAsSso = ({service}) => {
      if (service === 'sso') {
        const roleCredentials = {
          accessKeyId: 'ssoId',
          secretAccessKey: 'aSecret',
          sessionToken: 'aToken',
          expiration: Date.now() + HOUR
        }
        return {body: JSON.stringify({roleCredentials})}
      }
      if (service === 'oidc') {
        const token = {accessToken: 'new', expiresIn: 3600, refreshToken: 'r2'}
        return {body: JSON.stringify(token)}
      }
    }

    beforeEach(() => aws.respondWith(answerAsSso))

    it('Should use the token of `aws sso login`', async () => {
      const credentials = await find({
        '.aws/config': CONFIG,
        [CACHE]: JSON.stringify({accessToken: 'saved', expiresAt: inAnHour()})
      })

      expect(credentials.accessKeyId).toBe('ssoId')
      expect(aws.requests).toHaveLength(1)
      expect(aws.requests[0]).toMatchObject({
        host: 'portal.sso.eu-west-3.amazonaws.com',
        path: '/federation/credentials?account_id=123&role_name=Admin'
      })
      expect(aws.requests[0].headers['x-amz-sso_bearer_token']).toBe('saved')
    })

    it('Should accept a profile without `sso_session`', async () => {
      const url = 'https://company.awsapps.com/start'

      const credentials = await find({
        '.aws/config': `[default]\nsso_start_url=${url}\nsso_region=eu-west-3\nsso_account_id=123\nsso_role_name=Admin`,
        [`.aws/sso/cache/${sha1(url)}.json`]: JSON.stringify({
          accessToken: 'saved',
          expiresAt: inAnHour()
        })
      })

      expect(credentials.accessKeyId).toBe('ssoId')
    })

    it('Should refresh an expired token, and save the new one', async () => {
      const home = createFolder({
        '.aws/config': CONFIG,
        [CACHE]: JSON.stringify({
          accessToken: 'expired',
          clientId: 'aClient',
          clientSecret: 'aSecret',
          expiresAt: new Date(0).toISOString(),
          refreshToken: 'r1'
        })
      })

      const credentials = await find({}, {HOME: home})

      expect(credentials.accessKeyId).toBe('ssoId')
      expect(JSON.parse(aws.requests[0].body)).toEqual({
        clientId: 'aClient',
        clientSecret: 'aSecret',
        grantType: 'refresh_token',
        refreshToken: 'r1'
      })
      expect(aws.requests[1].headers['x-amz-sso_bearer_token']).toBe('new')
      const saved = JSON.parse(fs.readFileSync(path.join(home, CACHE)))
      expect(saved).toMatchObject({
        accessToken: 'new',
        clientId: 'aClient',
        refreshToken: 'r2'
      })
      expect(new Date(saved.expiresAt).getTime()).toBeGreaterThan(Date.now())
    })

    it('Should ask to log in without a valid token', async () => {
      const expired = {accessToken: 'a', expiresAt: new Date(0).toISOString()}

      for (const files of [{}, {[CACHE]: JSON.stringify(expired)}]) {
        const promise = find({'.aws/config': CONFIG, ...files})
        await expect(promise).rejects.toThrow('aws sso login')
      }
    })
  })

  describe('containers', () => {
    it('Should request them with the token', async () => {
      aws.respondWith(() => remoteCredentials('containerId'))
      const folder = createFolder({token: 'aFileToken\n'})
      const AWS_CONTAINER_CREDENTIALS_FULL_URI = `${aws.endpoint}/get?a=1`

      const credentials = await find(
        {},
        {
          AWS_CONTAINER_AUTHORIZATION_TOKEN: 'aToken',
          AWS_CONTAINER_CREDENTIALS_FULL_URI
        }
      )
      await find(
        {},
        {
          AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: path.join(folder, 'token'),
          AWS_CONTAINER_CREDENTIALS_FULL_URI
        }
      )

      expect(credentials).toMatchObject({
        accessKeyId: 'containerId',
        secretAccessKey: 'aSecret',
        sessionToken: 'aToken'
      })
      expect(aws.requests[0].path).toBe('/get?a=1')
      expect(aws.requests.map(({headers}) => headers.authorization)).toEqual([
        'aToken',
        'aFileToken'
      ])
    })

    it('Should not send the token to other machines without HTTPS', async () => {
      const promise = find(
        {},
        {AWS_CONTAINER_CREDENTIALS_FULL_URI: 'http://example.com/get'}
      )

      await expect(promise).rejects.toThrow('example.com')
    })
  })

  describe('EC2 instances', () => {
    const findInInstance = env =>
      find(
        {},
        {
          AWS_EC2_METADATA_DISABLED: '',
          AWS_EC2_METADATA_SERVICE_ENDPOINT: aws.endpoint,
          ...env
        }
      )
    const answerAsInstance = ({path}) => {
      if (path.endsWith('/api/token')) return {body: 'anInstanceToken'}
      if (path.endsWith('/security-credentials/')) return {body: 'aRole'}
      if (path.endsWith('/aRole')) return remoteCredentials('instanceId')
    }

    it('Should request the ones of its role', async () => {
      aws.respondWith(answerAsInstance)

      const credentials = await findInInstance()

      expect(credentials.accessKeyId).toBe('instanceId')
      expect(aws.requests.map(({method}) => method)).toEqual([
        'PUT',
        'GET',
        'GET'
      ])
      expect(aws.requests[2].headers['x-aws-ec2-metadata-token']).toBe(
        'anInstanceToken'
      )
    })

    it('Should work without tokens, unless it is disabled', async () => {
      aws.respondWith(request =>
        request.method === 'PUT' ? {status: 404} : answerAsInstance(request)
      )

      expect((await findInInstance()).accessKeyId).toBe('instanceId')
      await expect(
        findInInstance({AWS_EC2_METADATA_V1_DISABLED: 'true'})
      ).rejects.toThrow('EC2 instance')
    })
  })

  describe('provider', () => {
    const createProvider = () =>
      createCredentialsProvider({
        region: 'eu-west-1',
        env: {
          AWS_CONTAINER_CREDENTIALS_FULL_URI: aws.endpoint,
          HOME: createFolder()
        }
      })

    it('Should find them only once', async () => {
      aws.respondWith(() => remoteCredentials('anId'))
      const getCredentials = createProvider()

      await Promise.all([getCredentials(), getCredentials()])
      await getCredentials()

      expect(aws.requests).toHaveLength(1)
    })

    it('Should find them again, once, before they expire', async () => {
      const soon = new Date(Date.now() + 1000).toISOString()
      aws.respondWith(() =>
        aws.requests.length === 1
          ? remoteCredentials('old', soon)
          : remoteCredentials('new')
      )
      const getCredentials = createProvider()

      const found = await Promise.all([getCredentials(), getCredentials()])
      found.push(await getCredentials())

      expect(found.map(({accessKeyId}) => accessKeyId)).toEqual([
        'new',
        'new',
        'new'
      ])
      expect(aws.requests).toHaveLength(2)
    })

    it('Should say what failed if there are no credentials', async () => {
      aws.respondWith(() => ({status: 403, body: 'Not today'}))

      const err = await createCredentialsProvider({
        region: 'eu-west-1',
        env: {
          AWS_CONTAINER_CREDENTIALS_FULL_URI: aws.endpoint,
          AWS_EC2_METADATA_DISABLED: 'true',
          HOME: createFolder()
        }
      })().catch(err => err)

      expect(err.code).toBe('CredentialsError')
      expect(err.message).toBe(
        'No AWS credentials were found\n- container: Not today'
      )
    })
  })
})
