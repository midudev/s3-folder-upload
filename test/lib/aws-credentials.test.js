const {describe, expect, it} = require('bun:test')

const errors = require('../../lib/errors')
const awsCredentials = require('../../lib/aws-credentials')

describe('AWS Credentials', () => {
  describe('checkCredentialsConfig method', () => {
    it('Should return true if given args are complete', () => {
      const givenCredentials = {
        accessKeyId: 'aAccessKeyId',
        bucket: 'aBucket',
        region: 'aRegion',
        secretAccessKey: 'aSecretAccessKey'
      }
      const check = awsCredentials.checkCredentialsConfig({
        credentials: givenCredentials
      })
      expect(check, 'The check should be satisfied').toBe(true)
    })
    it('Should return false if given args are incomplete', () => {
      const givenCredentials = {
        accessKeyId: 'aAccessKeyId',
        bucket: 'aBucket',
        region: 'aRegion'
      }
      const check = awsCredentials.checkCredentialsConfig({
        credentials: givenCredentials
      })
      expect(check, 'The check should not be satisfied').toBe(false)
    })
    it('Should return false if no args are given', () => {
      const check = awsCredentials.checkCredentialsConfig()
      expect(check, 'The check should not be satisfied').toBe(false)
    })
  })
  describe('createCredentials method', () => {
    it('Should return credentials if its data is complete', () => {
      const givenCredentialsData = {
        accessKeyId: 'aAccessKeyId',
        bucket: 'aBucket',
        region: 'aRegion',
        secretAccessKey: 'aSecretAccessKey'
      }
      const credentials = awsCredentials.createCredentials({
        credentialsData: givenCredentialsData
      })
      expect(
        credentials,
        'The credentials data should be taken from given data object'
      ).toEqual(givenCredentialsData)
    })
    it('Should return data from process args if credentials data object is incomplete', () => {
      const givenCredentialsData = {}
      const givenProcessArgs = {
        aKey: 'value',
        accessKeyId: 'aAccessKeyId',
        bucket: 'aBucket',
        region: 'aRegion',
        secretAccessKey: 'aSecretAccessKey',
        someOtherKey: 'value'
      }
      const credentials = awsCredentials.createCredentials({
        credentialsData: givenCredentialsData,
        processArgs: givenProcessArgs
      })
      const expectedCredentials = {
        accessKeyId: 'aAccessKeyId',
        bucket: 'aBucket',
        region: 'aRegion',
        secretAccessKey: 'aSecretAccessKey'
      }
      expect(
        credentials,
        'The credentials data should be extracted from process args'
      ).toEqual(expectedCredentials)
    })
    it('Should return data from process env if credentials data object is incomplete', () => {
      const givenCredentialsData = {}
      const givenProcessArgs = {}
      const givenProcessEnv = {
        aKey: 'value',
        AWS_CREDENTIALS_PATH: '../test/resources/valid-aws-credentials.json',
        someOtherKey: 'value'
      }
      const credentials = awsCredentials.createCredentials({
        credentialsData: givenCredentialsData,
        processArgs: givenProcessArgs,
        processEnv: givenProcessEnv
      })

      const expectedCredentials = require('../resources/valid-aws-credentials.json')

      expect(
        credentials,
        'The credentials data should be extracted from process env'
      ).toEqual(expectedCredentials)
    })
    it('Should throw an error if no credentials could be created', () => {
      const givenCredentialsData = {}
      const givenProcessArgs = {}
      const givenProcessEnv = {
        aKey: 'value',
        AWS_CREDENTIALS_PATH:
          '../test/resources/incomplete-aws-credentials.json',
        someOtherKey: 'value'
      }
      expect(
        () =>
          awsCredentials.createCredentials({
            credentialsData: givenCredentialsData,
            processArgs: givenProcessArgs,
            processEnv: givenProcessEnv
          }),
        'The credentials creation should throw an error'
      ).toThrow(errors.INVALID_CREDENTIALS)
    })
    it('Should throw an invalid credentials error if credentials data is sent with all the keys but not all the values', () => {
      const givenCredentialsData = {
        bucket: 'aBucket',
        region: 'aRegion',
        accessKeyId: undefined,
        secretAccessKey: undefined
      }
      expect(
        () =>
          awsCredentials.createCredentials({
            credentialsData: givenCredentialsData
          }),
        'The credentials creation should throw an error'
      ).toThrow(errors.INVALID_CREDENTIALS)
    })

    it('Should create an undefined credentials when useIAMRoleCredentials is provided', () => {
      const credentialsData = {
        bucket: 'aBucket',
        region: 'aRegion',
        accessKeyId: undefined,
        secretAccessKey: undefined
      }

      expect(
        awsCredentials.createCredentials({
          credentialsData,
          useIAMRoleCredentials: true
        }),
        'The credentials creation should be undefined as it will be extracted from the IAMRole'
      ).toEqual({
        bucket: 'aBucket',
        region: 'aRegion'
      })
    })
  })
})
