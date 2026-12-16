const {describe, expect, it} = require('bun:test')

const getContentEncoding = require('../../lib/get-content-encoding')
const getContentType = require('../../lib/get-content-type')
const getDirectoryPrefix = require('../../lib/get-directory-prefix')

const FILE_TYPES = [
  // extension, content type, folder
  ['avif', 'image/avif', 'img'],
  ['css', 'text/css', 'css'],
  ['gif', 'image/gif', 'img'],
  ['html', 'text/html', 'html'],
  ['ico', 'image/x-icon', 'img'],
  ['js', 'application/javascript', 'js'],
  ['json', 'application/json', 'json'],
  ['pdf', 'application/pdf', 'other'],
  ['png', 'image/png', 'img'],
  ['svg', 'image/svg+xml', 'img'],
  ['txt', 'text/plain', 'other'],
  ['webp', 'image/webp', 'img'],
  ['woff', 'application/font-woff', 'font'],
  ['woff2', 'font/woff2', 'font'],
  ['xml', 'application/xml', 'other'],
  ['unknown', 'application/octet-stream', 'other']
]

describe('File types', () => {
  FILE_TYPES.forEach(([extension, contentType, folder]) => {
    it(`Should upload ${extension} files as ${contentType} to ${folder}`, () => {
      expect(getContentType(extension)).toBe(contentType)
      expect(getDirectoryPrefix(extension)).toBe(folder)
    })
  })

  it('Should upload jpg and jpeg files to img', () => {
    expect(getDirectoryPrefix('jpg')).toBe('img')
    expect(getDirectoryPrefix('jpeg')).toBe('img')
  })

  it.failing('Should upload jpg and jpeg files as image/jpeg', () => {
    expect(getContentType('jpg')).toBe('image/jpeg')
    expect(getContentType('jpeg')).toBe('image/jpeg')
  })

  it('Should know the encoding of compressed files', () => {
    expect(getContentEncoding('br')).toBe('br')
    expect(getContentEncoding('gz')).toBe('gzip')
    expect(getContentEncoding('gzip')).toBe('gzip')
    expect(getContentEncoding('js')).toBe(undefined)
  })
})
