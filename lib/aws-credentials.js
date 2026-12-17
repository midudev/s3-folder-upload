import fs from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'

import {INVALID_CREDENTIALS} from './errors.js'
import log from './output.js'

// It can be a JSON file, or a JavaScript one that exports the credentials
const require = createRequire(import.meta.url)

// With `useIAMRoleCredentials`, only the first ones are needed
const MINIMUM_FIELDS = ['bucket', 'region']
const ALL_FIELDS = [...MINIMUM_FIELDS, 'accessKeyId', 'secretAccessKey']

const pickCredentials = ({bucket, region, accessKeyId, secretAccessKey}) => ({
  accessKeyId,
  bucket,
  region,
  secretAccessKey
})

export const checkCredentialsConfig = ({
  credentials,
  useIAMRoleCredentials = false
} = {}) => {
  const fields = useIAMRoleCredentials ? MINIMUM_FIELDS : ALL_FIELDS
  const missingFields = fields.filter(field => !credentials?.[field])
  if (missingFields.length > 0) {
    log.info(`[credentials] Missing fields: ${missingFields.join(', ')}`)
    return false
  }
  return true
}

const readCredentials = credentialsPath => {
  // Before 3.0.0 a relative path was read from the folder of this file: it still works
  const resolvedPath = path.resolve(credentialsPath)
  const file = fs.existsSync(resolvedPath) ? resolvedPath : credentialsPath
  try {
    const credentials = pickCredentials(require(file))
    log.info(`[credentials] Reading from ${file}`)
    return credentials
  } catch {
    log.info(`[credentials] Impossible load credentials from ${file}`)
  }
}

export const createCredentials = ({
  credentialsData,
  processArgs = {},
  processEnv = {},
  useIAMRoleCredentials = false
} = {}) => {
  if (useIAMRoleCredentials) {
    log.info('[credentials] Using IAMRole Credentials...')
    // The rest of the credentials are found later, see aws-credentials-provider.js
    return {
      bucket: processArgs.bucket ?? credentialsData?.bucket,
      region: processArgs.region ?? credentialsData?.region
    }
  }

  log.info('[credentials] Checking credentials from parameters...')
  if (checkCredentialsConfig({credentials: credentialsData})) {
    log.success('[credentials] Using credentials passed by parameters')
    return credentialsData
  }

  log.info('[credentials] Checking credentials from CLI arguments...')
  const argsCredentials = pickCredentials(processArgs)
  if (checkCredentialsConfig({credentials: argsCredentials})) {
    log.success('[credentials] Using credentials from CLI arguments...')
    return argsCredentials
  }

  const credentialsPath =
    processEnv.AWS_CREDENTIALS_PATH || path.resolve('aws-credentials.json')
  log.info(`[credentials] Checking credentials from ${credentialsPath}...`)
  const fileCredentials = readCredentials(credentialsPath)
  if (
    fileCredentials &&
    checkCredentialsConfig({credentials: fileCredentials})
  ) {
    return fileCredentials
  }

  log.error('[credentials] ERROR: No credentials provided')
  throw new Error(INVALID_CREDENTIALS)
}
