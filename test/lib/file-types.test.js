import {describe, expect, it} from 'bun:test'

import {getFileType} from '../../lib/file-types.js'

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
  it.each(FILE_TYPES)(
    'Should upload %s files as %s to %s',
    (extension, contentType, folder) => {
      expect(getFileType(`lib/file.min.${extension}`)).toEqual({
        contentEncoding: undefined,
        contentType,
        folder
      })
    }
  )

  it('Should upload jpg and jpeg files to img', () => {
    expect(getFileType('photo.jpg').folder).toBe('img')
    expect(getFileType('photo.jpeg').folder).toBe('img')
  })

  it.failing('Should upload jpg and jpeg files as image/jpeg', () => {
    expect(getFileType('photo.jpg').contentType).toBe('image/jpeg')
    expect(getFileType('photo.jpeg').contentType).toBe('image/jpeg')
  })

  it.each([
    ['file.css.br', 'br'],
    ['file.css.gz', 'gzip'],
    ['file.css.gzip', 'gzip']
  ])('Should use the previous extension of %s', (file, contentEncoding) => {
    expect(getFileType(file)).toEqual({
      contentEncoding,
      contentType: 'text/css',
      folder: 'css'
    })
  })

  it.each(['LICENSE', 'constructor', 'a.b/LICENSE', 'file.gz'])(
    'Should not know the type of %s',
    file => {
      expect(getFileType(file)).toMatchObject({
        contentType: 'application/octet-stream',
        folder: 'other'
      })
    }
  )
})
