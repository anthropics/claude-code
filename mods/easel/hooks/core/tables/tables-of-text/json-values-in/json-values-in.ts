import Lists from '../../../lists'
import Patterns from '../../patterns'
import type Types from '../../types'
import { bracketedBlockOf } from './bracketed-block-of'
import { parsedJson } from './parsed-json'

/**
 * Reads JSON from the whole, then as values that span lines where they may,
 * then from one block, then line by line.
 *
 * The block runs from the first lone bracket to the last: pretty-printed
 * JSON in prose.
 *
 * @param text the text, with no invisible codes
 * @param maySpanLines whether a text that holds only JSON values, some of
 * them over several lines, is read as those values
 * @returns the values found, how many record lines do not parse, and the text
 * that gave no value
 */
export function jsonValuesIn(
  text: string,
  maySpanLines: boolean,
): Types.JsonValues {
  const wholeText = parsedJson(text)

  if (wholeText !== undefined) {
    return { values: [wholeText], unparsedLines: 0, unreadText: '' }
  }

  if (maySpanLines) {
    const values = text
      .split(Patterns.BETWEEN_VALUES)
      .map(part => parsedJson(part))
    const isAllJson = values.every(value => value !== undefined)

    if (isAllJson) {
      return { values, unparsedLines: 0, unreadText: '' }
    }
  }

  const lines = text.split('\n')
  const block = bracketedBlockOf(lines)
  const blockValue = parsedJson(block.join('\n'))

  if (blockValue !== undefined) {
    const startIndex = lines.indexOf(block[0] ?? '')

    return {
      values: [blockValue],
      unparsedLines: 0,
      unreadText: lines
        .toSpliced(startIndex, block.length)
        .join('\n'),
    }
  }

  const jsonLines = lines.filter(line => Patterns.JSON_LINE.test(line))
  const parsedLines = jsonLines.map(line => parsedJson(line))
  const readLines = new Set(
    jsonLines.filter((_line, index) => parsedLines[index] !== undefined),
  )

  return {
    values: parsedLines.filter(value => value !== undefined),
    unparsedLines: Lists.countOf(
      Lists.zip(jsonLines, parsedLines),
      ([line, value]) => value === undefined && Patterns.RECORD_LINE.test(line),
    ),
    unreadText: lines.filter(line => !readLines.has(line)).join('\n'),
  }
}
