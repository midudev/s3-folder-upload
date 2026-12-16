'use strict'

module.exports = ({allowedKeys = [], parameters = {}} = {}) => {
  let extractedParameters = {}
  allowedKeys.forEach(key => {
    if (Object.prototype.hasOwnProperty.call(parameters, key)) {
      extractedParameters[key] = parameters[key]
    }
  })
  return extractedParameters
}
