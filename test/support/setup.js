// Loaded before the tests (see bunfig.toml): the library reads the log level only once,
// when it is imported.
process.env.S3_FOLDER_UPLOAD_LOG = 'only_errors'

import {afterEach, beforeEach, mock, spyOn} from 'bun:test'

// Many tests provoke errors on purpose: keep them out of the report.
beforeEach(() => {
  spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => mock.restore())
