const expect = require('chai').expect

const getContentEncoding = require('../../lib/get-content-encoding')
const getContentType = require('../../lib/get-content-type')
const getDirectoryPrefix = require('../../lib/get-directory-prefix')
const knownBug = require('../support/known-bug')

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
      expect(getContentType(extension)).to.equal(contentType)
      expect(getDirectoryPrefix(extension)).to.equal(folder)
    })
  })

  it('Should upload jpg and jpeg files to img', () => {
    expect(getDirectoryPrefix('jpg')).to.equal('img')
    expect(getDirectoryPrefix('jpeg')).to.equal('img')
  })

  knownBug('Should upload jpg and jpeg files as image/jpeg', () => {
    expect(getContentType('jpg')).to.equal('image/jpeg')
    expect(getContentType('jpeg')).to.equal('image/jpeg')
  })

  it('Should know the encoding of compressed files', () => {
    expect(getContentEncoding('br')).to.equal('br')
    expect(getContentEncoding('gz')).to.equal('gzip')
    expect(getContentEncoding('gzip')).to.equal('gzip')
    expect(getContentEncoding('js')).to.equal(undefined)
  })
})
