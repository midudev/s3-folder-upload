// Finds the credentials in the same places, and in the same order, as the AWS SDK. It is used
// with `useIAMRoleCredentials`.

import {exec} from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {promisify} from 'node:util'

import {getDomain, readXml, sendRequest} from './aws-request.js'

const EXPIRATION_MARGIN = 60_000
const CONTAINER_HOST = 'http://169.254.170.2'
const CONTAINER_ALLOWED_HOSTS = [
  '127.0.0.1',
  '169.254.170.23', // Amazon EKS
  '[::1]',
  '[fd00:ec2::23]', // Amazon EKS
  'localhost'
]
const INSTANCE_HOST = {
  IPv4: 'http://169.254.169.254',
  IPv6: 'http://[fd00:ec2::254]'
}
// These services are in the same machine, or they do not exist
const LOCAL_OPTIONS = {httpOptions: {timeout: 1000}}

const isExpired = ({expiration}) =>
  Boolean(expiration) && new Date(expiration) - Date.now() < EXPIRATION_MARGIN

/** The sections of a file like `~/.aws/credentials`, as {default: {aws_access_key_id: '…'}}. */
const parseIni = text => {
  const sections = {__proto__: null}
  let section
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split(/(?:^|\s)[;#]/)[0].trim()
    const [, name] = line.match(/^\[(.+)\]$/) ?? []
    if (name) {
      section = sections[name.trim()] ??= {}
    } else if (section) {
      const [, key, value] = line.match(/^([^=]+)=(.+)$/) ?? []
      if (key) section[key.trim()] = value.trim()
    }
  }
  return sections
}

const readIni = file => fs.readFile(file, 'utf8').then(parseIni, () => ({}))

const getAwsFolder = env => path.join(env.HOME || os.homedir(), '.aws')

/** The profiles of the two files of `~/.aws`, and the `sso-session` sections. */
const readProfiles = async env => {
  const folder = getAwsFolder(env)
  const [credentials, config] = await Promise.all([
    readIni(
      env.AWS_SHARED_CREDENTIALS_FILE || path.join(folder, 'credentials')
    ),
    readIni(env.AWS_CONFIG_FILE || path.join(folder, 'config'))
  ])

  const profiles = {__proto__: null}
  for (const [section, values] of Object.entries(config)) {
    const name = section.replace(/^profile\s+/, '')
    // As in the AWS SDK v2, a profile of `credentials` does not need `config`
    if (credentials[name] && !env.AWS_SDK_LOAD_CONFIG) continue
    profiles[name] = {...values}
  }
  for (const [name, values] of Object.entries(credentials)) {
    profiles[name] = {...profiles[name], ...values}
  }
  return profiles
}

const assumeRole = async ({env, profile = {}, region, credentials, params}) => {
  const isRegional =
    region.startsWith('cn-') ||
    region.startsWith('us-gov-') ||
    (env.AWS_STS_REGIONAL_ENDPOINTS ?? profile.sts_regional_endpoints) ===
      'regional'

  const {body} = await sendRequest({
    endpoint: new URL(
      `https://sts.${isRegional ? `${region}.` : ''}${getDomain(region)}/`
    ),
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=utf-8'
    },
    body: new URLSearchParams({Version: '2011-06-15', ...params}).toString(),
    service: 'sts',
    region: isRegional ? region : 'us-east-1',
    credentials
  })
  return {
    accessKeyId: readXml(body, 'AccessKeyId'),
    secretAccessKey: readXml(body, 'SecretAccessKey'),
    sessionToken: readXml(body, 'SessionToken'),
    expiration: readXml(body, 'Expiration')
  }
}

const assumeRoleWithWebIdentity = async ({
  tokenFile,
  roleArn,
  roleSessionName,
  ...options
}) =>
  assumeRole({
    ...options,
    params: {
      Action: 'AssumeRoleWithWebIdentity',
      RoleArn: roleArn,
      RoleSessionName: roleSessionName || 's3-folder-upload',
      WebIdentityToken: (await fs.readFile(tokenFile, 'utf8')).trim()
    }
  })

/** The token that `aws sso login` saves, refreshed if it has expired. */
const getSsoToken = async ({env, region, cacheKey}) => {
  const name = crypto.hash('sha1', cacheKey)
  const file = path.join(getAwsFolder(env), 'sso', 'cache', `${name}.json`)
  const loginError = new Error(
    'The SSO session has expired or does not exist. Run `aws sso login`'
  )
  const token = await fs
    .readFile(file, 'utf8')
    .then(JSON.parse)
    .catch(() => {
      throw loginError
    })

  if (!isExpired({expiration: token.expiresAt})) return token.accessToken
  if (!token.refreshToken) throw loginError

  const {clientId, clientSecret, refreshToken} = token
  const {body} = await sendRequest({
    endpoint: new URL(`https://oidc.${region}.${getDomain(region)}/token`),
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      clientId,
      clientSecret,
      grantType: 'refresh_token',
      refreshToken
    })
  }).catch(() => {
    throw loginError
  })
  const refreshed = JSON.parse(body)
  const expiresAt = new Date(Date.now() + refreshed.expiresIn * 1000)
  const newToken = {
    ...token,
    accessToken: refreshed.accessToken,
    expiresAt: expiresAt.toISOString(),
    refreshToken: refreshed.refreshToken ?? refreshToken
  }
  // The refresh token can be used only once. Not saving it is not an error: the new access
  // token is valid.
  await fs
    .writeFile(file, JSON.stringify(newToken, null, 2), {mode: 0o600})
    .catch(() => {})
  return newToken.accessToken
}

const fromSso = async ({env, profile, profiles}) => {
  const {sso_session: session, sso_account_id, sso_role_name} = profile
  const {sso_region: region, sso_start_url: startUrl} = {
    ...profile,
    ...profiles[`sso-session ${session}`]
  }
  const accessToken = await getSsoToken({
    env,
    region,
    cacheKey: session ?? startUrl
  })
  const query = new URLSearchParams({
    account_id: sso_account_id,
    role_name: sso_role_name
  })
  // The token is a header and not a signature
  const {body} = await sendRequest({
    method: 'GET',
    endpoint: new URL(
      `https://portal.sso.${region}.${getDomain(region)}/federation/credentials?${query}`
    ),
    headers: {'x-amz-sso_bearer_token': accessToken}
  })
  return JSON.parse(body).roleCredentials
}

const fromProcess = async ({env, profile}) => {
  const {stdout} = await promisify(exec)(profile.credential_process, {env})
  const credentials = JSON.parse(stdout)
  if (credentials.Version !== 1) {
    throw new Error('The version of the `credential_process` is not 1')
  }
  return {
    accessKeyId: credentials.AccessKeyId,
    secretAccessKey: credentials.SecretAccessKey,
    sessionToken: credentials.SessionToken,
    expiration: credentials.Expiration
  }
}

/** The credentials of a profile. If it has a role, the `visited` profiles are its sources. */
const fromProfileName = async ({env, name, profiles, visited = []}) => {
  const profile = profiles[name]
  if (!profile) return
  const staticCredentials = profile.aws_access_key_id &&
    profile.aws_secret_access_key && {
      accessKeyId: profile.aws_access_key_id,
      secretAccessKey: profile.aws_secret_access_key,
      sessionToken: profile.aws_session_token
    }

  if (profile.sso_account_id && profile.sso_role_name) {
    return fromSso({env, profile, profiles})
  }

  // As in the AWS CLI, the keys of a source are used before its role. It can be the same
  // profile, with the role and the keys.
  if (profile.role_arn && !(visited.length > 0 && staticCredentials)) {
    if (visited.includes(name)) {
      throw new Error(`The \`source_profile\` of ${name} is a loop`)
    }
    const options = {env, profile, region: profile.region ?? 'us-east-1'}
    if (profile.web_identity_token_file) {
      return assumeRoleWithWebIdentity({
        ...options,
        tokenFile: profile.web_identity_token_file,
        roleArn: profile.role_arn,
        roleSessionName: profile.role_session_name
      })
    }

    const credentials = await fromProfileName({
      env,
      name: profile.source_profile,
      profiles,
      visited: [...visited, name]
    })
    if (!credentials) {
      throw new Error(`The \`source_profile\` of ${name} has no credentials`)
    }
    return assumeRole({
      ...options,
      credentials,
      params: {
        Action: 'AssumeRole',
        RoleArn: profile.role_arn,
        RoleSessionName: profile.role_session_name ?? 's3-folder-upload',
        ...(profile.external_id && {ExternalId: profile.external_id}),
        ...(profile.duration_seconds && {
          DurationSeconds: profile.duration_seconds
        })
      }
    })
  }

  if (staticCredentials) return staticCredentials
  if (profile.credential_process) return fromProcess({env, profile})
}

const fromEnvironment = ({env}) => {
  for (const prefix of ['AWS', 'AMAZON']) {
    const accessKeyId = env[`${prefix}_ACCESS_KEY_ID`]
    const secretAccessKey = env[`${prefix}_SECRET_ACCESS_KEY`]
    if (accessKeyId && secretAccessKey) {
      const sessionToken = env[`${prefix}_SESSION_TOKEN`]
      return {accessKeyId, secretAccessKey, sessionToken}
    }
  }
}

const fromProfile = async ({env}) =>
  fromProfileName({
    env,
    name: env.AWS_PROFILE || 'default',
    profiles: await readProfiles(env)
  })

/** The format of the services of AWS that give credentials to the machine they run in. */
const parseRemoteCredentials = body => {
  const credentials = JSON.parse(body)
  return {
    accessKeyId: credentials.AccessKeyId,
    secretAccessKey: credentials.SecretAccessKey,
    sessionToken: credentials.Token,
    expiration: credentials.Expiration
  }
}

const fromContainer = async ({env}) => {
  const {
    AWS_CONTAINER_AUTHORIZATION_TOKEN: token,
    AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: tokenFile,
    AWS_CONTAINER_CREDENTIALS_FULL_URI: fullUri,
    AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: relativeUri
  } = env
  if (!relativeUri && !fullUri) return

  const endpoint = new URL(
    relativeUri ? `${CONTAINER_HOST}${relativeUri}` : fullUri
  )
  if (
    !relativeUri &&
    endpoint.protocol !== 'https:' &&
    !CONTAINER_ALLOWED_HOSTS.includes(endpoint.hostname)
  ) {
    throw new Error(`The credentials cannot be requested to ${endpoint.host}`)
  }

  const authorization =
    token || (tokenFile && (await fs.readFile(tokenFile, 'utf8')).trim())
  const {body} = await sendRequest({
    ...LOCAL_OPTIONS,
    method: 'GET',
    endpoint,
    headers: {
      accept: 'application/json',
      ...(authorization && {authorization})
    }
  })
  return parseRemoteCredentials(body)
}

const fromWebIdentity = ({env, region}) => {
  const {
    AWS_ROLE_ARN: roleArn,
    AWS_ROLE_SESSION_NAME: roleSessionName,
    AWS_WEB_IDENTITY_TOKEN_FILE: tokenFile
  } = env
  if (!tokenFile || !roleArn) return
  return assumeRoleWithWebIdentity({
    env,
    region,
    tokenFile,
    roleArn,
    roleSessionName
  })
}

const fromInstance = async ({env}) => {
  if (env.AWS_EC2_METADATA_DISABLED) return

  const host =
    env.AWS_EC2_METADATA_SERVICE_ENDPOINT ||
    INSTANCE_HOST[env.AWS_EC2_METADATA_SERVICE_ENDPOINT_MODE || 'IPv4']
  const read = async (path, options) => {
    const endpoint = new URL(`/latest/${path}`, host)
    return (await sendRequest({...LOCAL_OPTIONS, ...options, endpoint})).body
  }

  const token = await read('api/token', {
    method: 'PUT',
    headers: {'x-aws-ec2-metadata-token-ttl-seconds': '21600'}
  }).catch(err => {
    // The first version of the service has no tokens
    const isV1Disabled = env.AWS_EC2_METADATA_V1_DISABLED ?? 'false'
    if (isV1Disabled !== 'false') throw err
  })

  const options = {
    method: 'GET',
    headers: token ? {'x-aws-ec2-metadata-token': token} : {}
  }
  const rolesPath = 'meta-data/iam/security-credentials/'
  const [role] = (await read(rolesPath, options)).split('\n')
  return parseRemoteCredentials(await read(`${rolesPath}${role}`, options))
}

const PROVIDERS = {
  'environment variables': fromEnvironment,
  profile: fromProfile,
  container: fromContainer,
  'web identity': fromWebIdentity,
  'EC2 instance': fromInstance
}

const findCredentials = async options => {
  const errors = []
  for (const [name, provider] of Object.entries(PROVIDERS)) {
    try {
      const credentials = await provider(options)
      if (credentials?.accessKeyId && credentials.secretAccessKey) {
        return credentials
      }
    } catch (err) {
      errors.push(`- ${name}: ${err.message || err.code}`)
    }
  }

  const error = new Error(
    ['No AWS credentials were found', ...errors].join('\n')
  )
  const code = 'CredentialsError'
  throw Object.assign(error, {name: code, code})
}

/** Returns a function that gives the credentials, and finds them again before they expire. */
export const createCredentialsProvider = ({region, env = process.env}) => {
  let current

  return async () => {
    current ??= findCredentials({env, region})
    const previous = current
    if (isExpired(await previous) && current === previous) {
      current = findCredentials({env, region})
    }
    return current
  }
}
