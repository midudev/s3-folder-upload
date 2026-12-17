import {describe, expect, it} from 'bun:test'

import {parseArgs} from '../../lib/parse-args.js'

const DEFAULTS = {useFoldersForFileTypes: false, useIAMRoleCredentials: false}

describe('parseArgs', () => {
  it.each([
    // what it checks, arguments, expected result
    [
      'folders',
      ['dist/css', 'dist/js'],
      {directories: ['dist/css', 'dist/js']}
    ],
    ['--name=value', ['dist', '--bucket=a=b'], {bucket: 'a=b'}],
    ['--name value', ['--bucket', 'a', 'dist'], {bucket: 'a'}],
    ['an empty value', ['dist', '--uploadFolder='], {uploadFolder: ''}],
    ['no value', ['dist', '--uploadFolder'], {uploadFolder: ''}],
    [
      'no value before other option',
      ['dist', '--uploadFolder', '--region=r'],
      {uploadFolder: '', region: 'r'}
    ],
    ['the last value', ['dist', '--region=a', '--region=b'], {region: 'b'}],
    ['numbers as text', ['dist', '--bucket=1e3'], {bucket: '1e3'}],
    [
      'every --exclude',
      ['dist', '--exclude=a', '--exclude', 'b'],
      {exclude: ['a', 'b']}
    ],
    [
      'a flag',
      ['dist', '--useIAMRoleCredentials'],
      {useIAMRoleCredentials: true}
    ],
    [
      'a flag before the folder',
      ['--useIAMRoleCredentials', 'dist'],
      {useIAMRoleCredentials: true}
    ],
    [
      'a flag with =false',
      ['dist', '--useIAMRoleCredentials=false'],
      {useIAMRoleCredentials: false}
    ],
    [
      'a flag with true or false',
      [
        '--useIAMRoleCredentials',
        'true',
        '--useFoldersForFileTypes',
        'false',
        'dist'
      ],
      {useIAMRoleCredentials: true}
    ],
    [
      'a flag with --no-',
      ['--no-useIAMRoleCredentials', 'dist'],
      {useIAMRoleCredentials: false}
    ],
    [
      'unknown options, with their value',
      ['--foo', 'bar', '-x', 'y', 'dist'],
      {}
    ],
    [
      'what goes after --',
      ['--', 'dist', '--bucket=a'],
      {directories: ['dist', '--bucket=a']}
    ]
  ])('Should read %s', (_, args, expected) => {
    expect(parseArgs(args)).toEqual({
      directories: ['dist'],
      ...DEFAULTS,
      ...expected
    })
  })

  it('Should not change the given arguments', () => {
    const args = ['dist', '--bucket', 'a']
    parseArgs(args)
    expect(args).toEqual(['dist', '--bucket', 'a'])
  })
})
