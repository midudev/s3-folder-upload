'use strict'

// Loaded before the tests: the library reads the log level only once, when required.
process.env.S3_FOLDER_UPLOAD_LOG = 'only_errors'

const sinon = require('sinon')

// Many tests provoke errors on purpose: keep them out of the report.
beforeEach(() => sinon.stub(console, 'error'))
afterEach(() => console.error.restore())
