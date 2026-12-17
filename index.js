import path from 'node:path'

import {
  checkCredentialsConfig,
  createCredentials
} from './lib/aws-credentials.js'
import {createInvalidationConfig} from './lib/aws-invalidation-parameters.js'
import {INVALID_CREDENTIALS} from './lib/errors.js'
import log from './lib/output.js'
import {parseArgs} from './lib/parse-args.js'
import {uploadDirectory} from './lib/upload-directory.js'

const DEFAULT_DIRECTORY_NAME = 'statics'
const DEFAULT_OPTIONS = {
  useFoldersForFileTypes: true,
  useIAMRoleCredentials: false
}

// It is not `async` because it throws, instead of rejecting, without valid credentials
const s3FolderUpload = (
  directoryToUpload = DEFAULT_DIRECTORY_NAME,
  credentials,
  options,
  invalidation,
  filesOptions
) => {
  options = {...DEFAULT_OPTIONS, ...options}
  const {useIAMRoleCredentials} = options
  const processArgs = parseArgs(process.argv.slice(2))

  credentials = createCredentials({
    useIAMRoleCredentials,
    processArgs,
    credentialsData: credentials,
    processEnv: process.env
  })
  if (!checkCredentialsConfig({credentials, useIAMRoleCredentials})) {
    throw new Error(INVALID_CREDENTIALS)
  }

  invalidation = createInvalidationConfig({
    invalidationData: invalidation,
    processArgs
  })

  const directoryPath = path.resolve(directoryToUpload)
  log.info(`[config] Directory to upload:\n\t ${directoryPath}`)

  return uploadDirectory({
    directoryPath,
    credentials,
    options,
    invalidation,
    filesOptions
  })
}

export default s3FolderUpload
// With this name, `require('s3-folder-upload')` returns the function
export {s3FolderUpload as 'module.exports'}
