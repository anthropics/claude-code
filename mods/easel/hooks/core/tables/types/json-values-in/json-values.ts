/**
 * `unparsedLines` start like a JSON record but do not parse. `unreadText` is
 * the lines that gave no value, these among them.
 */
export type JsonValues = {
  values: unknown[]
  unparsedLines: number
  unreadText: string
}
