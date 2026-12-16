const {describe, expect, it} = require('bun:test')

const getFileExtension = require('../../lib/get-file-extension')

describe('GetFileExtension', () => {
  it('Should return the expected extension of a javascript file', () => {
    expect(getFileExtension('file.js')).toBe('js')
  })

  it('Should return the expected extension of a css file', () => {
    expect(getFileExtension('file.css')).toBe('css')
  })

  it('Should return the expected extension (css) of a brotli file', () => {
    expect(getFileExtension('file.css.br', {previous: true})).toBe('css')
  })

  it('Should return the expected extension (js) of a gzip file with extension .gzip', () => {
    expect(getFileExtension('file.js.gzip', {previous: true})).toBe('js')
  })

  it('Should return the expected extension (js) of a gzip file with extension .gz', () => {
    expect(getFileExtension('file.js.gz', {previous: true})).toBe('js')
  })
})
