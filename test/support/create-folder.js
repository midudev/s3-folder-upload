'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')

const created = []

/** Creates a temporary folder with the given files, as {'js/app.js': 'content'}, and returns its path. */
const createFolder = (files = {}, name = 'statics') => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 's3-folder-upload-'))
  created.push(root)
  const folder = path.join(root, name)
  fs.mkdirSync(folder)
  Object.keys(files).forEach(file => {
    const filePath = path.join(folder, file)
    fs.mkdirSync(path.dirname(filePath), {recursive: true})
    fs.writeFileSync(filePath, files[file])
  })
  return folder
}

const removeFolders = () =>
  created
    .splice(0)
    .forEach(root => fs.rmSync(root, {recursive: true, force: true}))

module.exports = {createFolder, removeFolders}
