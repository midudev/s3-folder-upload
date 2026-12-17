import {describe, expect, it} from 'bun:test'

import {buildParameters} from '../../lib/build-cli-parameters.js'
import {
  INVALID_CREDENTIALS,
  NO_DIRECTORIES_TO_UPLOAD
} from '../../lib/errors.js'

const credentials = {
  accessKeyId: 'aKeyId',
  bucket: 'aBucket',
  region: 'aRegion',
  secretAccessKey: 'aSecret'
}
const credentialsArgs = Object.entries(credentials).map(
  ([name, value]) => `--${name}=${value}`
)

describe('Build Parameters', () => {
  it('Should separate the folders, the credentials, the options and the invalidation', () => {
    const parameters = buildParameters({
      args: [
        'dist/css',
        '--ACL=none',
        '--exclude=fonts',
        '--uploadFolder=v1',
        '--useFoldersForFileTypes',
        '--awsDistributionId=aDistributionId',
        '--awsInvalidationPath=/*',
        ...credentialsArgs,
        'dist/js'
      ]
    })

    expect(parameters).toEqual({
      directories: ['dist/css', 'dist/js'],
      credentials,
      options: {
        ACL: 'none',
        exclude: ['fonts'],
        uploadFolder: 'v1',
        useFoldersForFileTypes: true,
        useIAMRoleCredentials: false
      },
      invalidation: {
        awsDistributionId: 'aDistributionId',
        awsInvalidationPath: '/*'
      }
    })
  })

  it('Should only need the bucket and the region with `useIAMRoleCredentials`', () => {
    const parameters = buildParameters({
      args: ['dist', '--useIAMRoleCredentials', '--bucket=b', '--region=r']
    })

    expect(parameters.credentials).toEqual({bucket: 'b', region: 'r'})
    expect(parameters.invalidation).toBeUndefined()
  })

  it('Should fail without credentials', () => {
    const args = ['dist', '--bucket=b']
    const env = {AWS_CREDENTIALS_PATH: 'missing.json'}

    expect(() => buildParameters({args, env})).toThrow(INVALID_CREDENTIALS)
  })

  it('Should fail if no directories are defined', () => {
    expect(() => buildParameters({args: credentialsArgs})).toThrow(
      NO_DIRECTORIES_TO_UPLOAD
    )
  })
})
