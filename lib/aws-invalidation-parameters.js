export const checkInvalidationConfig = ({invalidation} = {}) =>
  Boolean(invalidation?.awsDistributionId && invalidation.awsInvalidationPath)

/** The invalidation of the parameters or, if it is not complete, of the CLI arguments. */
export const createInvalidationConfig = ({
  invalidationData,
  processArgs = {}
} = {}) => {
  const {awsDistributionId, awsInvalidationPath} = processArgs
  return [invalidationData, {awsDistributionId, awsInvalidationPath}].find(
    invalidation => checkInvalidationConfig({invalidation})
  )
}
