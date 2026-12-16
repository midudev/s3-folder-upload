'use strict'

// Loaded before the tests (see bunfig.toml): the library reads the log level only once,
// when it is required.
process.env.S3_FOLDER_UPLOAD_LOG = 'only_errors'
// The library hides this notice by itself, but some tests load the SDK before it
process.env.AWS_SDK_JS_SUPPRESS_MAINTENANCE_MODE_MESSAGE = '1'

const {afterEach, beforeEach, mock, spyOn} = require('bun:test')

// Many tests provoke errors on purpose: keep them out of the report.
beforeEach(() => {
  spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => mock.restore())
