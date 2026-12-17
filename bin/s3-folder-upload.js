#!/usr/bin/env node

import s3FolderUpload from '../index.js'
import {buildParameters} from '../lib/build-cli-parameters.js'
import log from '../lib/output.js'

try {
  const {directories, credentials, options, invalidation} = buildParameters({
    args: process.argv.slice(2),
    env: process.env
  })
  await Promise.all(
    directories.map(directory =>
      s3FolderUpload(directory, credentials, options, invalidation)
    )
  )
} catch (err) {
  log.error(`[error] ${err.message}`, true)
}
