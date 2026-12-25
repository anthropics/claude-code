/**
 * A file's hunks as the body draws them: one `Code` source per hunk in
 * order, and whether any of a line was left out.
 */
export type CodeBody = {
  sources: readonly string[]
  isTruncated: boolean
}
