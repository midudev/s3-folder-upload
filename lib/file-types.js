const DEFAULT_CONTENT_TYPE = 'application/octet-stream'
const DEFAULT_FOLDER = 'other'

// The folder is the one of the files with `useFoldersForFileTypes`
const FILE_TYPES = {
  avif: {contentType: 'image/avif', folder: 'img'},
  css: {contentType: 'text/css', folder: 'css'},
  gif: {contentType: 'image/gif', folder: 'img'},
  html: {contentType: 'text/html', folder: 'html'},
  ico: {contentType: 'image/x-icon', folder: 'img'},
  jpeg: {contentType: 'image/jpg', folder: 'img'},
  jpg: {contentType: 'image/jpg', folder: 'img'},
  js: {contentType: 'application/javascript', folder: 'js'},
  json: {contentType: 'application/json', folder: 'json'},
  pdf: {contentType: 'application/pdf'},
  png: {contentType: 'image/png', folder: 'img'},
  svg: {contentType: 'image/svg+xml', folder: 'img'},
  txt: {contentType: 'text/plain'},
  webp: {contentType: 'image/webp', folder: 'img'},
  woff: {contentType: 'application/font-woff', folder: 'font'},
  woff2: {contentType: 'font/woff2', folder: 'font'},
  xml: {contentType: 'application/xml'}
}

const CONTENT_ENCODINGS = new Map([
  ['br', 'br'],
  ['gz', 'gzip'],
  ['gzip', 'gzip']
])

/** The headers and the folder of a file. `app.js.gz` is JavaScript, encoded with gzip. */
export const getFileType = file => {
  const extensions = file.split('.')
  const contentEncoding = CONTENT_ENCODINGS.get(extensions.at(-1))
  const extension = extensions.at(contentEncoding ? -2 : -1)
  const {contentType = DEFAULT_CONTENT_TYPE, folder = DEFAULT_FOLDER} =
    FILE_TYPES[extension] ?? {}

  return {contentEncoding, contentType, folder}
}
