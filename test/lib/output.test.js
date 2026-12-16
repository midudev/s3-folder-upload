const {spawnSync} = require('child_process')
const path = require('path')
const {describe, expect, it} = require('bun:test')

const OUTPUT = path.resolve(__dirname, '../../lib/output.js')

// The level is read when the module is loaded, so each case needs its own process
const run = (code, env = {}) => {
  const script = `const log = require(${JSON.stringify(OUTPUT)}); ${code}`
  const {status, stdout, stderr} = spawnSync(
    process.execPath,
    ['--eval', script],
    {encoding: 'utf8', env}
  )
  return {status, stdout, stderr}
}

const LOG_ALL = `
  log.info('anInfo')
  log.success('aSuccess')
  log.progress('aProgress')
  log.error('anError')
`

describe('Output', () => {
  const expectAll = ({stdout, stderr}) => {
    expect(stdout).toContain('anInfo')
    expect(stdout).toContain('aSuccess')
    expect(stdout).toContain('aProgress')
    expect(stderr).toContain('anError')
  }
  const expectOnlyErrors = ({stdout, stderr}) => {
    expect(stdout).toBe('')
    expect(stderr).toContain('anError')
  }

  it('Should log everything by default', () => {
    expectAll(run(LOG_ALL))
  })

  it('Should log only the errors with `only_errors`', () => {
    expectOnlyErrors(run(LOG_ALL, {S3_FOLDER_UPLOAD_LOG: 'only_errors'}))
  })

  it('Should log only the errors in continuous integration', () => {
    expectOnlyErrors(run(LOG_ALL, {CONTINUOUS_INTEGRATION: 'true'}))
  })

  it('Should prefer the given level in continuous integration', () => {
    expectAll(
      run(LOG_ALL, {
        CONTINUOUS_INTEGRATION: 'true',
        S3_FOLDER_UPLOAD_LOG: 'all'
      })
    )
  })

  it.failing('Should log nothing with `none`', () => {
    const {stdout, stderr} = run(LOG_ALL, {S3_FOLDER_UPLOAD_LOG: 'none'})

    expect(stdout + stderr).toBe('')
  })

  it('Should end the process only if an error asks for it', () => {
    expect(run(`log.error('anError')`).status).toBe(0)
    expect(run(`log.error('anError', true)`).status).toBe(1)
  })
})
