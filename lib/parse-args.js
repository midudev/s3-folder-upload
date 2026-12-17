const BOOLEANS = ['useFoldersForFileTypes', 'useIAMRoleCredentials']
const MULTIPLE = ['exclude']
const STRINGS = [
  ...MULTIPLE,
  'ACL',
  'accessKeyId',
  'awsDistributionId',
  'awsInvalidationPath',
  'bucket',
  'region',
  'secretAccessKey',
  'uploadFolder'
]

const isOption = arg => /^-./.test(arg)
const isBoolean = arg => arg === 'true' || arg === 'false'

/**
 * Reads `--name=value`, `--name value`, `--name` and `--no-name`. What is not an option is
 * a directory.
 *
 * `parseArgs` of `node:util` is not enough: it does not accept `--name=false`, and the value
 * of an unknown option, as in `--name value`, would be another directory.
 */
export const parseArgs = args => {
  const directories = []
  const values = Object.fromEntries(BOOLEANS.map(name => [name, false]))
  const pending = [...args]

  while (pending.length > 0) {
    const arg = pending.shift()
    if (arg === '--') {
      directories.push(...pending.splice(0))
      continue
    }
    if (!isOption(arg)) {
      directories.push(arg)
      continue
    }

    const [, negation, name, inlineValue] = arg.match(
      /^--?(no-)?([^=]*)(?:=(.*))?$/s
    )
    const hasNextValue =
      inlineValue === undefined &&
      !negation &&
      pending.length > 0 &&
      (BOOLEANS.includes(name) ? isBoolean(pending[0]) : !isOption(pending[0]))
    const value = hasNextValue ? pending.shift() : inlineValue

    if (BOOLEANS.includes(name)) {
      values[name] = !negation && value !== 'false'
    } else if (MULTIPLE.includes(name)) {
      values[name] = [...(values[name] ?? []), value ?? '']
    } else if (STRINGS.includes(name)) {
      values[name] = value ?? ''
    }
  }

  return {directories, ...values}
}
