'use strict'

const LIMIT_CONCURRENT_FILES = 5

const fs = require('fs')
const {promisify} = require('util')

const globby = require('globby')

const awsClient = require('../lib/aws-client')
const awsInvalidationParameters = require('../lib/aws-invalidation-parameters')
const log = require('../lib/output')
const mapLimit = require('../lib/map-limit')

const isDirectory = directoryPath => {
  try {
    return fs.statSync(directoryPath).isDirectory()
  } catch (_) {
    return false
  }
}

const getFiles = directoryPath => {
  if (isDirectory(directoryPath)) {
    // With `cwd` the path is not read as a pattern, so it can have parentheses or
    // backslashes, and the files are already relative to it.
    return globby(['**/*'], {cwd: directoryPath, onlyFiles: true})
  }
  // It can still be a pattern, like `dist/*`
  return globby([`${directoryPath}/**/*`], {onlyFiles: true})
}

const uploadDirectory = (
  directoryPath,
  credentials,
  options,
  invalidation,
  filesOptions
) => {
  awsClient.init({credentials, options})

  const s3 = awsClient.S3()

  log.info(`[fs] Reading directory...`)

  return new Promise((resolve, reject) => {
    getFiles(directoryPath)
      .then(filesToUpload => {
        if (filesToUpload.length === 0 && !fs.existsSync(directoryPath)) {
          log.error(`[warn] The directory ${directoryPath} doesn't exist`)
        }
        log.info(`[fs] Got ${filesToUpload.length} files to upload\n`)
        log.info(`[network] Upload ${filesToUpload.length} files...`)

        return mapLimit(
          filesToUpload,
          LIMIT_CONCURRENT_FILES,
          promisify(s3.uploadFile({directoryPath, options, filesOptions}))
        )
          .then(filesUploaded => {
            log.progress('> All files uploaded successfully!', true)
            log.info(
              `\n[result] URLs of uploaded files\n${filesUploaded.join('\n')}`
            )

            if (
              awsInvalidationParameters.checkInvalidationConfig({invalidation})
            ) {
              const cloudfront = awsClient.CloudFront()
              cloudfront
                .createInvalidation({
                  distribution: invalidation.awsDistributionId,
                  paths: [invalidation.awsInvalidationPath]
                })
                .then(result => {
                  log.info(
                    `\n[result] Cloudfront invalidation created: ${
                      result && result.Invalidation && result.Invalidation.Id
                    }`
                  )
                  resolve()
                })
                .catch(err => {
                  log.error(err, true)
                  reject(err)
                })
            } else {
              resolve()
            }
          })
          .catch(err => {
            if (err) {
              log.error(err, true)
              reject(err)
            }
          })
      })
      .catch(_ => {
        const errorMsg = `Cannot read directory ${directoryPath} or doesn't exist`
        log.error(errorMsg, true)
        reject(new Error(errorMsg))
      })
  })
}

module.exports = uploadDirectory
