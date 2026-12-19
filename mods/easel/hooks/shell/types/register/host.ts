/**
 * What a host that compiles the module in says itself. An installed copy has
 * none of it, and asks `$`.
 */
export type Host = {
  /**
   * Whether the session renders for a screen reader, the flag
   * `--ax-screen-reader` included.
   */
  isReaderOn?: () => boolean

  /**
   * Whether an app is expected to join the session, so that the tool is
   * offered from the start.
   */
  isAppExpected?: () => boolean

  /**
   * Whether a chart call waits for the answers of its own batch.
   */
  isBatchAwaited?: () => boolean

  /**
   * Whether charts are withheld, by what the host holds now.
   */
  isRegulated?: () => boolean

  /**
   * Brings that answer up to date, before a chart call is refused.
   */
  askAnew?: () => Promise<void>

  /**
   * A note to the model in place of an automatic chart, and whether it is on.
   */
  chartNote?: { isOn: () => boolean; of: (toolUseId: string) => string }
}
