import {createCredentials} from './aws-credentials.js'
import {createInvalidationConfig} from './aws-invalidation-parameters.js'
import {NO_DIRECTORIES_TO_UPLOAD} from './errors.js'
import log from './output.js'
import {parseArgs} from './parse-args.js'

export const buildParameters = ({args = [], env = {}} = {}) => {
  const processArgs = parseArgs(args)
  const {
    directories,
    ACL,
    exclude,
    uploadFolder,
    useFoldersForFileTypes,
    useIAMRoleCredentials
  } = processArgs

  if (directories.length === 0) {
    log.error(`[warn] You need to specify a directory located on the root.
      For example: s3-folder-upload statics`)
    throw new Error(NO_DIRECTORIES_TO_UPLOAD)
  }

  return {
    directories,
    credentials: createCredentials({
      processArgs,
      processEnv: env,
      useIAMRoleCredentials
    }),
    options: {
      ACL,
      exclude,
      uploadFolder,
      useFoldersForFileTypes,
      useIAMRoleCredentials
    },
    invalidation: createInvalidationConfig({processArgs})
  }
}
