'use strict'

/**
 * Like `it`, for a bug that is still open. The test describes the right behaviour, so it is
 * expected to fail: it passes while the bug is there and fails once it is fixed, to remind
 * you to change it to `it`.
 */
module.exports = (title, test) =>
  it(`KNOWN BUG: ${title}`, async () => {
    try {
      await test()
    } catch (err) {
      if (err.name === 'AssertionError') return
      throw err
    }
    throw new Error('This bug is fixed: change `knownBug` to `it` in this test')
  })
