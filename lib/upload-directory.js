import fs from 'node:fs'
import {glob, readdir, readFile, stat} from 'node:fs/promises'
import path from 'node:path'

import {createCloudFront} from './aws-cloudfront.js'
import {createCredentialsProvider} from './aws-credentials-provider.js'
import {checkInvalidationConfig} from './aws-invalidation-parameters.js'
import {createS3} from './aws-s3.js'
import {getFileType} from './file-types.js'
import log from './output.js'

const LIMIT_CONCURRENT_FILES = 5
const DEFAULT_ACL = 'public-read'
const NO_ACL = 'none'
const DEFAULT_CACHE_CONTROL = 'public, max-age=31536000'
const DEFAULT_EXPIRES = 31536000

// The paths of Windows have backslashes, and the keys and the patterns do not
const withSlashes = filePath => filePath.replaceAll(path.sep, '/')

/**
 * Returns a function that says if a file or folder is excluded. They are relative to the
 * directory, as the paths and patterns of `exclude`.
 */
const createFilter = (directoryPath, exclude) => {
  const excluded = [exclude]
    .flat()
    .filter(Boolean)
    // `assets/fonts` instead of `./assets/fonts/`
    .map(name => withSlashes(name).replace(/^(\.\/)+|\/+$/g, ''))
    .filter(Boolean)
  // Names like `[id].html` are valid, but as a pattern they match other files
  const patterns = excluded.filter(
    name => !fs.existsSync(path.join(directoryPath, name))
  )

  return file =>
    excluded.includes(file) ||
    patterns.some(pattern => path.matchesGlob(file, pattern))
}

/** The files of the directory and its subfolders, without the hidden and the excluded ones. */
async function* walk(directoryPath, isExcluded, folder = '') {
  const entries = await readdir(path.join(directoryPath, folder))
  for (const name of entries) {
    const file = folder ? `${folder}/${name}` : name
    if (name.startsWith('.') || isExcluded(file)) continue

    // It follows the links. The ones to nowhere are ignored.
    const stats = await stat(path.join(directoryPath, file)).catch(() => {})
    if (stats?.isDirectory()) yield* walk(directoryPath, isExcluded, file)
    else if (stats?.isFile()) yield file
  }
}

const isDirectory = directoryPath =>
  fs.statSync(directoryPath, {throwIfNoEntry: false})?.isDirectory()

const getFiles = async (directoryPath, exclude) => {
  if (fs.existsSync(directoryPath)) {
    // If it is a file, it throws
    const isExcluded = createFilter(directoryPath, exclude)
    return Array.fromAsync(walk(directoryPath, isExcluded))
  }

  // It can still be a pattern, like `dist/*`
  const files = new Set()
  for await (const folder of glob(directoryPath)) {
    if (!isDirectory(folder)) continue
    const isExcluded = createFilter(folder, exclude)
    for await (const file of walk(folder, isExcluded)) {
      files.add(withSlashes(path.join(folder, file)))
    }
  }
  return [...files]
}

/** A date as a header. The numbers are seconds. */
const formatDate = value => {
  const isSeconds = !(value instanceof Date) && /^\d+$/.test(value)
  const date = new Date(isSeconds ? value * 1000 : value)
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`Expires is not a valid date: ${value}`)
  }
  return date.toUTCString()
}

const getObject = async ({directoryPath, file, options}) => {
  const {contentEncoding, contentType, folder} = getFileType(file)
  const acl = options.ACL || DEFAULT_ACL
  const headers = {
    'cache-control': options.CacheControl || DEFAULT_CACHE_CONTROL,
    'content-encoding': options.ContentEncoding || contentEncoding,
    'content-type': contentType,
    expires: formatDate(options.Expires || DEFAULT_EXPIRES),
    'x-amz-acl': acl === NO_ACL ? undefined : acl
  }

  return {
    key: [options.uploadFolder, options.useFoldersForFileTypes && folder, file]
      .filter(Boolean)
      .join('/'),
    body: await readFile(path.resolve(directoryPath, file)),
    headers: Object.fromEntries(
      Object.entries(headers).filter(([, value]) => value !== undefined)
    )
  }
}

/** Like `Promise.all(items.map(task))`, with at most `limit` tasks at the same time. */
const mapLimit = async (items, limit, task) => {
  const results = []
  const pending = items.entries()
  let hasFailed = false

  const worker = async () => {
    // All the workers take the items from the same iterator
    for (const [index, item] of pending) {
      if (hasFailed) return
      try {
        results[index] = await task(item)
      } catch (err) {
        hasFailed = true
        throw err
      }
    }
  }

  await Promise.all(Array.from({length: limit}, worker))
  return results
}

/** Prints the error and ends the process, also when it is used as a library. */
const fail = (err, message = err) => {
  log.error(message, true)
  throw err
}

const createClientOptions = ({credentials, useIAMRoleCredentials}) => {
  const {
    accessKeyId,
    secretAccessKey,
    sessionToken,
    bucket,
    region,
    // These ones are for other services that are compatible with S3
    endpoint,
    s3ForcePathStyle,
    httpOptions,
    maxRetries
  } = credentials

  return {
    bucket,
    region,
    endpoint,
    s3ForcePathStyle,
    httpOptions,
    maxRetries,
    getCredentials: useIAMRoleCredentials
      ? createCredentialsProvider({region})
      : async () => ({accessKeyId, secretAccessKey, sessionToken})
  }
}

export const uploadDirectory = async ({
  directoryPath,
  credentials,
  options,
  invalidation,
  filesOptions = {}
}) => {
  const {useIAMRoleCredentials} = options
  const clientOptions = createClientOptions({
    credentials,
    useIAMRoleCredentials
  })
  const s3 = createS3(clientOptions)

  log.info(`[fs] Reading directory...`)
  const files = await getFiles(directoryPath, options.exclude).catch(() => {
    const message = `Cannot read directory ${directoryPath} or doesn't exist`
    fail(new Error(message), message)
  })

  if (files.length === 0 && !fs.existsSync(directoryPath)) {
    log.error(`[warn] The directory ${directoryPath} doesn't exist`)
  }
  log.info(`[fs] Got ${files.length} files to upload\n`)
  log.info(`[network] Upload ${files.length} files...`)

  const urls = await mapLimit(files, LIMIT_CONCURRENT_FILES, async file => {
    log.progress(`Uploading ${file}...`)
    const object = await getObject({
      directoryPath,
      file,
      options: {...options, ...filesOptions[file]}
    })
    const url = await s3.putObject(object)
    log.progress(`Uploaded ${file}...`)
    return url
  }).catch(err => fail(err))

  log.progress('> All files uploaded successfully!', true)
  log.info(`\n[result] URLs of uploaded files\n${urls.join('\n')}`)

  if (checkInvalidationConfig({invalidation})) {
    const {awsDistributionId, awsInvalidationPath} = invalidation
    log.info(
      `[cloudfront] Invalidating paths on ${awsDistributionId} distribution`
    )
    const id = await createCloudFront(clientOptions)
      .createInvalidation({
        distribution: awsDistributionId,
        paths: [awsInvalidationPath]
      })
      .catch(err => fail(err))
    log.info(`\n[result] Cloudfront invalidation created: ${id}`)
  }
}
