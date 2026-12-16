const {CONTINUOUS_INTEGRATION, S3_FOLDER_UPLOAD_LOG} = process.env
const FRAMES = ['-', '\\', '|', '/']
const LOG_LEVELS = {
  all: 2,
  only_errors: 1,
  none: 0
}
const DEFAULT_LOG_LEVEL = CONTINUOUS_INTEGRATION
  ? LOG_LEVELS.only_errors
  : LOG_LEVELS.all
const LOG = LOG_LEVELS[S3_FOLDER_UPLOAD_LOG] || DEFAULT_LOG_LEVEL
const CLEAR_PREVIOUS_LINE = '\x1b[1A\x1b[2K'
let loadingPosition = 0
let isProgressLast = false

/** Writes over the previous progress, if it is still the last line of the terminal. */
const updateProgress = line => {
  const {columns, isTTY} = process.stdout
  const clear = isTTY && isProgressLast ? CLEAR_PREVIOUS_LINE : ''
  // A longer line would take several, and only the last one would be cleared
  process.stdout.write(`${clear}${isTTY ? line.slice(0, columns) : line}\n`)
  isProgressLast = true
}

module.exports = {
  error(err, forceExit) {
    isProgressLast = false
    LOG > LOG_LEVELS.none && console.error('\x1b[31m%s\x1b[0m', err)
    if (forceExit) {
      process.exit(1)
    }
  },

  info(msg) {
    isProgressLast = false
    LOG > LOG_LEVELS.only_errors && console.log('\x1b[33m%s\x1b[0m', msg)
  },

  progress(msg, clean) {
    if (LOG > LOG_LEVELS.only_errors) {
      const frame = clean ? '' : FRAMES[loadingPosition++ % FRAMES.length]
      updateProgress(`${frame} ${msg}`)
    }
  },

  success(msg) {
    isProgressLast = false
    LOG > LOG_LEVELS.only_errors && console.log('\x1b[32m%s\x1b[0m', msg)
  }
}
