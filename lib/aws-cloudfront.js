import {getDomain, readXml, sendRequest} from './aws-request.js'

const API_VERSION = '2020-05-31'

// It is a global service, with one region for China and another one for the rest
const getServiceRegion = region =>
  region.startsWith('cn-') ? 'cn-northwest-1' : 'us-east-1'
const getServiceUrl = region =>
  region.startsWith('cn-')
    ? `https://cloudfront.cn-northwest-1.${getDomain(region)}`
    : `https://cloudfront.${getDomain(region)}`

const escapeXml = text =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const createCloudFront = ({
  region,
  endpoint,
  getCredentials,
  ...requestOptions
}) => ({
  /** Creates the invalidation and returns its id. */
  async createInvalidation({distribution, paths}) {
    const body = [
      `<InvalidationBatch xmlns="http://cloudfront.amazonaws.com/doc/${API_VERSION}/">`,
      `<Paths><Quantity>${paths.length}</Quantity><Items>`,
      ...paths.map(path => `<Path>${escapeXml(path)}</Path>`),
      `</Items></Paths><CallerReference>${Date.now()}</CallerReference>`,
      '</InvalidationBatch>'
    ].join('')

    const response = await sendRequest({
      ...requestOptions,
      endpoint: new URL(
        `/${API_VERSION}/distribution/${encodeURIComponent(distribution)}/invalidation`,
        endpoint ?? getServiceUrl(region)
      ),
      headers: {'content-type': 'application/xml'},
      body,
      service: 'cloudfront',
      region: getServiceRegion(region),
      credentials: await getCredentials()
    })
    return readXml(response.body, 'Id')
  }
})
