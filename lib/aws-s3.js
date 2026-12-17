import crypto from 'node:crypto'
import net from 'node:net'

import {encodePath, getDomain, sendRequest} from './aws-request.js'

const ACCESS_POINT = /^arn:aws[\w-]*:s3:([\w-]+):(\d+):accesspoint[:/]([\w-]+)$/
const DNS_NAME = /^(?!.*\.\.)(?!.*(\d+\.){3}\d)[a-z\d][a-z\d.-]{1,61}[a-z\d]$/

const getEndpointUrl = ({region, endpoint}) => {
  if (endpoint) {
    return new URL(
      /^https?:\/\//.test(endpoint) ? endpoint : `https://${endpoint}`
    )
  }
  const service = region === 'us-east-1' ? 's3' : `s3.${region}`
  return new URL(`https://${service}.${getDomain(region)}`)
}

/** The URL of the bucket: `https://bucket.s3.region.amazonaws.com`, when its name allows it. */
export const getBucketUrl = ({bucket, region, endpoint, s3ForcePathStyle}) => {
  const [, pointRegion, account, accessPoint] = bucket.match(ACCESS_POINT) ?? []
  if (accessPoint) {
    return new URL(
      `https://${accessPoint}-${account}.s3-accesspoint.${pointRegion}.${getDomain(pointRegion)}`
    )
  }

  const url = getEndpointUrl({region, endpoint})
  // The certificate of AWS is not valid for the subdomains of a subdomain
  const isSubdomain =
    !s3ForcePathStyle &&
    DNS_NAME.test(bucket) &&
    !net.isIP(url.hostname.replace(/^\[|\]$/g, '')) &&
    !(url.protocol === 'https:' && bucket.includes('.'))

  if (isSubdomain) {
    url.hostname = `${bucket}.${url.hostname}`
  } else {
    url.pathname = `${url.pathname.replace(/\/$/, '')}/${encodePath(bucket)}`
  }
  return url
}

export const createS3 = ({
  bucket,
  region,
  endpoint,
  s3ForcePathStyle,
  getCredentials,
  ...requestOptions
}) => {
  let bucketRegion = bucket.match(ACCESS_POINT)?.[1] ?? region

  const putInRegion = async ({key, body, headers, region}) => {
    const url = getBucketUrl({bucket, region, endpoint, s3ForcePathStyle})
    const path = `${url.pathname.replace(/\/$/, '')}/${encodePath(key)}`
    await sendRequest({
      ...requestOptions,
      method: 'PUT',
      endpoint: url,
      path,
      headers: {
        ...headers,
        // Required by the buckets with Object Lock
        'content-md5': crypto.hash('md5', body, 'base64')
      },
      body,
      service: 's3',
      region,
      credentials: await getCredentials()
    })
    return `${url.origin}${path}`
  }

  return {
    /** Uploads the file and returns its URL. */
    async putObject(object) {
      const region = bucketRegion
      try {
        return await putInRegion({...object, region})
      } catch (err) {
        if (!err.region || err.region === region) throw err
        // The bucket is in another region: the next files are sent to it directly
        bucketRegion = err.region
        return putInRegion({...object, region: bucketRegion})
      }
    }
  }
}
