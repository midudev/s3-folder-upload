'use strict'

const fs = require('fs')
const path = require('path')

const log = require('./output')
const getContentEncoding = require('./get-content-encoding')
const getContentType = require('./get-content-type')
const getDirectoryPrefix = require('./get-directory-prefix')
const getFileExtension = require('./get-file-extension')

const DEFAULT_ACL = 'public-read'
const NO_ACL = 'none'
const CACHE_CONTROL = 'public, max-age=31536000'
const EXPIRES = 31536000 // 1 year

const init = ({awsS3, bucket}) => ({
  uploadFile: uploadFile({awsS3, bucket})
})

const uploadFile =
  ({awsS3, bucket}) =>
  ({directoryPath, options = {}, filesOptions = {}} = {}) => {
    return (file, done) => {
      const filePath = path.resolve(directoryPath, file)
      const fileBuffer = fs.readFileSync(filePath)
      let fileExtension = getFileExtension(file)

      const contentEncoding = getContentEncoding(fileExtension)
      fileExtension = contentEncoding
        ? getFileExtension(file, {previous: true})
        : fileExtension

      const metaData = getContentType(fileExtension)
      log.progress(`Uploading ${file}...`)

      const onUpload = (err, data) => {
        if (err) {
          done(err)
        } else {
          log.progress(`Uploaded ${file}...`)
          done(null, data.Location)
        }
      }

      const fileOptions = Object.assign({}, options, filesOptions[file])

      const uploadKey = fileOptions.useFoldersForFileTypes
        ? `${getDirectoryPrefix(fileExtension)}/${file}`
        : file

      const key = fileOptions.uploadFolder
        ? `${fileOptions.uploadFolder}/${uploadKey}`
        : uploadKey

      const acl = fileOptions.ACL || DEFAULT_ACL

      const uploadConfig = {
        ACL: acl === NO_ACL ? undefined : acl,
        Body: fileBuffer,
        Bucket: bucket,
        CacheControl: fileOptions.CacheControl || CACHE_CONTROL,
        ContentEncoding: fileOptions.ContentEncoding || contentEncoding,
        ContentType: metaData,
        Expires: fileOptions.Expires || EXPIRES,
        Key: key
      }

      awsS3.upload(uploadConfig, onUpload)
    }
  }

module.exports = init
