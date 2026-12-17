import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const created = []

/** Creates a temporary folder with the given files, as {'js/app.js': 'content'}, and returns its path. */
export const createFolder = (files = {}, name = 'statics') => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 's3-folder-upload-'))
  created.push(root)
  const folder = path.join(root, name)
  fs.mkdirSync(folder)
  for (const [file, content] of Object.entries(files)) {
    const filePath = path.join(folder, file)
    fs.mkdirSync(path.dirname(filePath), {recursive: true})
    fs.writeFileSync(filePath, content)
  }
  return folder
}

export const removeFolders = () => {
  for (const root of created.splice(0)) {
    fs.rmSync(root, {recursive: true, force: true})
  }
}
