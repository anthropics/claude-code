import Limits from '../../../limits'
import type Types from '../../../types'
import { parsedJson } from '../../json-values-in/parsed-json'

/**
 * A bracket, or a string with the colon that makes it a key before a value.
 * The closing quote is optional, or a cut string would take quadratic time.
 */
const TOKEN =
  /[{}]|("(?:[^"\\\n]|\\[^\n])*"?)(\s*:(?=\s*(?:["[{\d-]|true|false|null|NaN|Infinity)))?/g

/**
 * Finds the records in a text by their brackets and keys alone.
 *
 * One that starts a line ends all before it, so a record that was cut short
 * doesn't take in the next.
 *
 * @param text the text, JSON or not
 * @returns the records, those of a text inside the text included
 */
export function recordsIn(text: string): Types.TextRecord[] {
  const outside: Types.TextRecord = { keys: new Set(), inside: [] }
  let open = [outside]

  for (const { 0: token, 1: quoted, 2: colon, index } of text.matchAll(TOKEN)) {
    const isLineStart = index === 0 || text[index - 1] === '\n'

    if (token === '{') {
      const record: Types.TextRecord = { keys: new Set(), inside: [] }

      open = isLineStart ? [outside] : open

      if (open.length <= Limits.MAX_JSON_DEPTH) {
        open.at(-1)?.inside.push(record)
      }

      open.push(record)
    } else if (token === '}') {
      if (open.length > 1) {
        open.pop()
      }
    } else if (colon !== undefined) {
      open.at(-1)?.keys.add(String(parsedJson(quoted ?? '')))
    } else if (token.includes('{')) {
      open.at(-1)?.inside.push(...recordsIn(String(parsedJson(token))))
    }
  }

  return outside.inside
}
