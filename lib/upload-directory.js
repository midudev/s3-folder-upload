'use strict'

const LIMIT_CONCURRENT_FILES = 5

const fs = require('fs')
const path = require('path')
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

// In a pattern the backslashes of the Windows paths would escape the next character
const withSlashes = filePath => filePath.split(path.sep).join('/')

/** The paths to exclude, without empty ones, as `assets/fonts` instead of `./assets/fonts/`. */
const cleanExclude = exclude =>
  []
    .concat(exclude)
    .filter(Boolean)
    .map(pattern =>
      withSlashes(pattern)
        .replace(/^(\.\/)+/, '')
        .replace(/\/+$/, '')
    )
    .filter(Boolean)

const getFiles = async (directoryPath, exclude) => {
  const excluded = cleanExclude(exclude)
  // Names like `[id].html` are valid, but as a pattern they match other files
  const patterns = excluded.filter(
    name => !fs.existsSync(path.join(directoryPath, name))
  )
  const options = {
    // It would look for the excluded folders in the one where the process runs
    expandDirectories: false,
    // Each pattern can match files or folders
    ignore: patterns.concat(patterns.map(pattern => `${pattern}/**`)),
    onlyFiles: true
  }
  const files = isDirectory(directoryPath)
    ? // With `cwd` the path is not read as a pattern, so it can have parentheses or
      // backslashes, and the files are already relative to it.
      await globby(['**/*'], Object.assign({cwd: directoryPath}, options))
    : // It can still be a pattern, like `dist/*`
      await globby([`${withSlashes(directoryPath)}/**/*`], options)

  return files.filter(
    file => !excluded.some(name => file === name || file.startsWith(`${name}/`))
  )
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
    getFiles(directoryPath, options.exclude)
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
