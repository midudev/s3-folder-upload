const {describe, expect, it, spyOn} = require('bun:test')

const errors = require('../../lib/errors')

const buildParameters = require('../../lib/build-cli-parameters')
const awsCredentials = require('../../lib/aws-credentials')
const awsInvalidationParameters = require('../../lib/aws-invalidation-parameters')

const validCredentials = require('../resources/valid-aws-credentials.json')

describe('Build Parameters', () => {
  it('Should return unnamed parameters as an array of directories', () => {
    const givenArgs = [
      '--namedArg1=value1',
      'dist/css',
      'dist/js',
      '--namedArg2=value2'
    ]

    spyOn(awsCredentials, 'createCredentials').mockReturnValue(validCredentials)
    spyOn(
      awsInvalidationParameters,
      'createInvalidationConfig'
    ).mockReturnValue(undefined)

    const parameters = buildParameters({args: givenArgs})

    expect(parameters.directories, 'directories should be an array').toBeArray()
    expect(
      parameters.directories,
      'directories should contain the given unnamed args'
    ).toEqual(['dist/css', 'dist/js'])
  })
  it('Should create credentials giving the process and env data to be extracted', () => {
    const givenArgs = [
      'dist',
      '--accessKeyId=aKeyId',
      '--bucket=aBucket',
      '--region=aRegion',
      '--secretAccessKey=aSecret'
    ]
    const givenEnv = {
      AWS_CREDENTIALS_PATH: '../whatever.json'
    }

    spyOn(awsCredentials, 'createCredentials').mockReturnValue(validCredentials)
    spyOn(
      awsInvalidationParameters,
      'createInvalidationConfig'
    ).mockReturnValue(undefined)

    const parameters = buildParameters({args: givenArgs, env: givenEnv})

    expect(parameters.credentials, 'credentials are not as expected').toEqual(
      validCredentials
    )
    expect(
      [
        awsCredentials.createCredentials.mock.lastCall[0].processArgs
          .accessKeyId,
        awsCredentials.createCredentials.mock.lastCall[0].processEnv
          .AWS_CREDENTIALS_PATH
      ],
      'credentials were not created with expected args'
    ).toEqual(['aKeyId', '../whatever.json'])
  })
  it('Should extract options from named parameters', () => {
    const givenArgs = ['dist', '--useFoldersForFileTypes=false']
    const givenEnv = {}

    spyOn(awsCredentials, 'createCredentials').mockReturnValue(validCredentials)
    spyOn(
      awsInvalidationParameters,
      'createInvalidationConfig'
    ).mockReturnValue(undefined)

    const parameters = buildParameters({args: givenArgs, env: givenEnv})

    const expectedOptions = {
      useFoldersForFileTypes: false,
      useIAMRoleCredentials: false
    }
    expect(parameters.options, 'options are not as expected').toEqual(
      expectedOptions
    )
  })
  it('Should create cloudfront invalidation data from process args', () => {
    const givenArgs = [
      'dist',
      '--awsDistributionId=aDistributionId',
      '--awsInvalidationPath=aPath'
    ]

    const expectedInvalidation = {
      distribution: 'aDistributionId',
      path: 'aPath'
    }

    spyOn(awsCredentials, 'createCredentials').mockReturnValue(validCredentials)
    spyOn(
      awsInvalidationParameters,
      'createInvalidationConfig'
    ).mockReturnValue(expectedInvalidation)

    const parameters = buildParameters({args: givenArgs})

    expect(parameters.invalidation, 'invalidation is not as expected').toEqual(
      expectedInvalidation
    )
    expect(
      [
        awsInvalidationParameters.createInvalidationConfig.mock.lastCall[0]
          .processArgs.awsDistributionId,
        awsInvalidationParameters.createInvalidationConfig.mock.lastCall[0]
          .processArgs.awsInvalidationPath
      ],
      'data was not created with expected args'
    ).toEqual([expectedInvalidation.distribution, expectedInvalidation.path])
  })
  it('Should fail if no directories are defined', () => {
    const givenArgs = []
    const givenEnv = {}

    expect(() => buildParameters({args: givenArgs, env: givenEnv})).toThrow(
      errors.NO_DIRECTORIES_TO_UPLOAD
    )
  })
})
