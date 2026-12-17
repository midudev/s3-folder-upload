<div align="center">

# s3-folder-upload

**Upload a folder to Amazon S3, from the command line or from Node.js.**

[![npm version](https://badgen.net/npm/v/s3-folder-upload)](https://www.npmjs.com/package/s3-folder-upload)
[![npm downloads](https://badgen.net/npm/dm/s3-folder-upload)](https://www.npmjs.com/package/s3-folder-upload)
[![License](https://badgen.net/npm/license/s3-folder-upload)](https://www.npmjs.com/package/s3-folder-upload)

[CLI](#cli) · [Node.js](#nodejs) · [Options](#options) · [Credentials](#credentials) · [Troubleshooting](#troubleshooting)

</div>

- Uploads the whole folder, with its subfolders, several files at a time.
- Sets the `Content-Type`, `Content-Encoding` and cache headers of each file.
- Can invalidate your CloudFront distribution when the upload ends.
- Has no dependencies: it does not need the AWS SDK.

## Quick start

Save your credentials in `aws-credentials.json`, and add that file to your `.gitignore`:

```json
{
  "accessKeyId": "<your access key id>",
  "secretAccessKey": "<your secret access key>",
  "region": "eu-west-1",
  "bucket": "my-bucket"
}
```

Then upload a folder:

```bash
npx s3-folder-upload dist
```

When it ends, it prints the URL of each file:

```
> All files uploaded successfully!

[result] URLs of uploaded files
https://my-bucket.s3.eu-west-1.amazonaws.com/index.html
https://my-bucket.s3.eu-west-1.amazonaws.com/assets/app.css
https://my-bucket.s3.eu-west-1.amazonaws.com/assets/app.js
```

> [!IMPORTANT]
> Files are public by default, with the `public-read` ACL. New S3 buckets have ACLs disabled and reject it: add `--ACL=none`. See [Bucket permissions](#bucket-permissions).

## Install

```bash
npm install s3-folder-upload -D
```

It needs Node.js 26 or later, the current LTS, and it is tested on Linux, macOS and Windows. For older versions of Node.js, use the version 2: `npm install s3-folder-upload@2 -D`.

Do you come from the version 2? See [Upgrade to the version 3](#upgrade-to-the-version-3).

## CLI

```bash
s3-folder-upload <folder> [more folders] [options]
```

| Option                     | Description                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `--bucket`                 | Name of the bucket                                                                                                   |
| `--region`                 | Region of the bucket, like `eu-west-1`                                                                               |
| `--accessKeyId`            | Your access key id                                                                                                   |
| `--secretAccessKey`        | Your secret access key                                                                                               |
| `--useIAMRoleCredentials`  | Find the credentials in the standard places of AWS. See [Credentials](#credentials)                                  |
| `--uploadFolder`           | Folder of the bucket to upload the files to. By default, the root                                                    |
| `--exclude`                | File or folder that is not uploaded. Repeat it for each one. See [Exclude files](#exclude-files)                     |
| `--ACL`                    | Who can access the files. Use `none` if your bucket has ACLs disabled. See [Bucket permissions](#bucket-permissions) |
| `--useFoldersForFileTypes` | Group the files in folders by type. See [File types](#file-types)                                                    |
| `--awsDistributionId`      | CloudFront distribution to invalidate. It needs `--awsInvalidationPath` too                                          |
| `--awsInvalidationPath`    | Path to invalidate, like `"/*"`. Use quotes, so your terminal does not expand the `*`                                |

For example, to upload `dist` to the `v2` folder of the bucket and clear the CloudFront cache:

```bash
s3-folder-upload dist --uploadFolder=v2 --awsDistributionId=E1A2B3C4D5 --awsInvalidationPath="/v2/*"
```

The other [options](#options), like `CacheControl`, are only available from Node.js.

## Node.js

```js
import s3FolderUpload from 's3-folder-upload'
// or: const s3FolderUpload = require('s3-folder-upload')

const credentials = {
  accessKeyId: process.env.MY_ACCESS_KEY_ID,
  secretAccessKey: process.env.MY_SECRET_ACCESS_KEY,
  region: 'eu-west-1',
  bucket: 'my-bucket'
}

const options = {
  useFoldersForFileTypes: false,
  uploadFolder: 'v2'
}

// Optional: clears the CloudFront cache when the upload ends
const invalidation = {
  awsDistributionId: 'E1A2B3C4D5',
  awsInvalidationPath: '/v2/*'
}

// Optional: options for some files, by their path inside the folder
const filesOptions = {
  'index.html': {CacheControl: 'no-cache'}
}

await s3FolderUpload('dist', credentials, options, invalidation, filesOptions)
console.log('Done!')
```

Only the folder is required. To skip a parameter, use `undefined`.

If an upload fails, it prints the error and ends the process with the exit code 1.

## Options

| Option                   | Default                            | Description                                                                                          |
| ------------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `useFoldersForFileTypes` | `true` (`false` in the CLI)        | Group the files in folders by type. See [File types](#file-types)                                    |
| `uploadFolder`           | The root of the bucket             | Folder of the bucket to upload the files to                                                          |
| `exclude`                | Nothing                            | Files and folders that are not uploaded, as an array. See [Exclude files](#exclude-files)            |
| `useIAMRoleCredentials`  | `false`                            | Find the credentials in the standard places of AWS. See [Credentials](#credentials)                  |
| `ACL`                    | `'public-read'`                    | Who can access the files. Use `'none'` to send no ACL. See [Bucket permissions](#bucket-permissions) |
| `CacheControl`           | `'public, max-age=31536000'`       | `Cache-Control` header. The default is one year                                                      |
| `ContentEncoding`        | `br` or `gzip`, from the extension | `Content-Encoding` header, for compressed files that keep their original extension                   |
| `Expires`                | A date in the past                 | `Expires` header, as a `Date`. Browsers ignore it if `Cache-Control` has `max-age`                   |

`ACL`, `CacheControl`, `ContentEncoding` and `Expires` can also be set for each file, with `filesOptions`.

### Exclude files

`exclude` takes the paths of files and folders, read from the folder you upload, or patterns:

```js
const options = {
  exclude: ['app.js', 'fonts', '**/*.map']
}
```

In the CLI, repeat the option. Use quotes for the patterns, so your terminal does not expand them:

```bash
s3-folder-upload dist --exclude=app.js --exclude=fonts --exclude="**/*.map"
```

| To exclude                                | Use         |
| ----------------------------------------- | ----------- |
| `dist/app.js`, but not `dist/lib/app.js`  | `app.js`    |
| The `dist/fonts` folder, with its content | `fonts`     |
| Every `app.js`, also in the subfolders    | `**/app.js` |
| Every source map                          | `**/*.map`  |

Hidden files and folders, the ones that start with a dot, are never uploaded.

### Cache

Files are cached for a year, which is right if their names change with their content, like `app.3f2a1b.js`. For the files that keep their name, like `index.html`, set a shorter cache with `filesOptions`. Otherwise, your visitors may keep seeing the old version.

### File types

With `useFoldersForFileTypes`, the files are grouped by their extension. For example, `app.js` is uploaded to `js/app.js`:

| Folder  | Extensions                                                |
| ------- | --------------------------------------------------------- |
| `css`   | `css`                                                     |
| `font`  | `woff`, `woff2`                                           |
| `html`  | `html`                                                    |
| `img`   | `avif`, `gif`, `ico`, `jpeg`, `jpg`, `png`, `svg`, `webp` |
| `js`    | `js`                                                      |
| `json`  | `json`                                                    |
| `other` | Everything else                                           |

The `Content-Type` is set for those extensions, and also for `pdf`, `txt` and `xml`. Other files are sent as `application/octet-stream`.

For files compressed as `.br`, `.gz` or `.gzip`, the previous extension is used: `app.js.gz` is sent as JavaScript, with `Content-Encoding: gzip`.

## Credentials

They are read from the first of these places that has the four fields, `accessKeyId`, `secretAccessKey`, `region` and `bucket`:

1. The `credentials` parameter, from Node.js.
2. The command line: `--accessKeyId`, `--secretAccessKey`, `--region` and `--bucket`.
3. The JSON file in the `AWS_CREDENTIALS_PATH` environment variable.
4. If that variable is not set, the `aws-credentials.json` file of the current folder.

With `useIAMRoleCredentials` you only need the `bucket` and the `region`. The rest is read from the first of these places that has it, as the AWS SDK does:

1. The environment variables `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`.
2. Your profile of `~/.aws`, the one in `AWS_PROFILE` or the default one. It can have keys, a role, SSO (run `aws sso login` before) or a `credential_process`.
3. The role of the container, in Amazon ECS and EKS.
4. The web identity of `AWS_WEB_IDENTITY_TOKEN_FILE` and `AWS_ROLE_ARN`.
5. The role of the EC2 instance.

### GitHub Actions

With `useIAMRoleCredentials` you don't need to save any AWS key in your repository:

```yaml
permissions:
  id-token: write
  contents: read

steps:
  - uses: actions/checkout@v7
  - uses: actions/setup-node@v7
    with:
      node-version: 26
  - uses: aws-actions/configure-aws-credentials@v6
    with:
      role-to-assume: arn:aws:iam::123456789012:role/deploy
      aws-region: eu-west-1
  - run: npx s3-folder-upload dist --useIAMRoleCredentials --bucket=my-bucket --region=eu-west-1
```

## Bucket permissions

The ACL you need depends on your bucket. Set it with `--ACL` in the CLI, or with the `ACL` option in Node.js:

| Your bucket                                          | Use                        |
| ---------------------------------------------------- | -------------------------- |
| Has ACLs disabled, the default of S3 for new buckets | `none`                     |
| Has ACLs enabled, and the files are public           | The default, `public-read` |
| Has ACLs enabled, and the files are private          | `private`                  |

With `none`, the policy of your bucket decides who can read the files.

This is the IAM policy that the user or role needs. `s3:PutObjectAcl` is only for buckets with ACLs, and `cloudfront:CreateInvalidation` only for invalidations:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:PutObjectAcl"],
      "Resource": "arn:aws:s3:::my-bucket/*"
    },
    {
      "Effect": "Allow",
      "Action": "cloudfront:CreateInvalidation",
      "Resource": "arn:aws:cloudfront::123456789012:distribution/E1A2B3C4D5"
    }
  ]
}
```

## Logs

Set the `S3_FOLDER_UPLOAD_LOG` environment variable to `only_errors` to hide the progress, or to `none` to hide the errors too, both in the CLI and in Node.js:

```bash
S3_FOLDER_UPLOAD_LOG=only_errors s3-folder-upload dist
```

## Upgrade to the version 3

Most projects only need Node.js 26 or later. The options, the paths of the files in the bucket and their headers are the same as in the version 2, and `require` still works.

Check these changes if they affect you:

- The AWS SDK is not used any more, so the configuration of `AWS.config` is ignored.
- The files are sent in one request, instead of in parts of 5 MB. The limit is still 2 GB for each file.
- A relative `AWS_CREDENTIALS_PATH` is read from the current folder.
- `useIAMRoleCredentials` reads `~/.aws/config` without `AWS_SDK_LOAD_CONFIG`. If a profile is also in `~/.aws/credentials`, that file is used, as before.
- `S3_FOLDER_UPLOAD_LOG=none` hides everything. Before, it was ignored.
- In macOS and Windows, the patterns of `exclude` ignore the case.

## Troubleshooting

**`AccessControlListNotSupported: The bucket does not allow ACLs`**<br>
Your bucket has ACLs disabled. Use `--ACL=none` in the CLI, or `ACL: 'none'` in Node.js.

**`AccessDenied`**<br>
Check the [IAM policy](#bucket-permissions). If it is right, your bucket may be blocking public access: use the `private` ACL, or `none` if it has ACLs disabled.

**I uploaded a new version, but I still see the old one**<br>
Files with the same path are always overwritten, so it is probably [cached](#cache). If you use CloudFront, invalidate it too.

**Some files are missing**<br>
Hidden files and folders, the ones that start with a dot, are not uploaded.

**Can it delete the old files of the bucket?**<br>
No, it only uploads files.

## Development

You need [Bun](https://bun.sh) and Node.js. The tests use a local server instead of AWS, so you don't need an account.

```bash
bun install
bun test
bun lint
bun fmt
```

## License

ISC © [Miguel Ángel Durán](https://midu.dev)
