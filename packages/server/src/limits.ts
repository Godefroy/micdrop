/**
 * The delays the server gives up after, so that nothing it waits for can
 * leave a call silent for good. Read at each use, which lets the tests of
 * this package shorten them. Not exported from the package.
 */
export const serverLimits = {
  /**
   * How long the assistant voice has to stay quiet before an answer counts
   * as over, when a transport hangs up after the goodbye. A synthesis pauses
   * between two sentences, never this long.
   */
  answerSettle: 1000, // ms

  /** How long a hang up waits for the goodbye, whatever holds it up */
  hangUpMaxWait: 30000, // ms

  /**
   * How long a turn the user ended waits for its transcript before the
   * client gets the turn back. A speech to text that never answers would
   * otherwise leave the client waiting for good. A transcript that lands
   * later is still answered.
   */
  transcriptMaxWait: 10000, // ms
}
