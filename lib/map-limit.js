'use strict'

/** Like `Promise.all(items.map(task))`, with at most `limit` tasks at the same time. */
module.exports = async (items, limit, task) => {
  const results = []
  let next = 0

  const worker = async () => {
    while (next < items.length) {
      const index = next++
      try {
        results[index] = await task(items[index])
      } catch (err) {
        next = items.length // do not start more tasks
        throw err
      }
    }
  }

  await Promise.all(Array.from({length: limit}, worker))
  return results
}
