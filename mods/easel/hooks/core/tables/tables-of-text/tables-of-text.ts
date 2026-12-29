import Casting from '../../casting'
import Json from '../../json'
import Lists from '../../lists'
import Texts from '../../texts'
import Patterns from '../patterns'
import Words from '../words'
import { cutTable } from './cut-table'
import { isOneTable } from './is-one-table'
import { jsonValuesIn } from './json-values-in'
import { recordsLeftOut } from './records-left-out'
import { tablesOfJson } from './tables-of-json'
import { tablesOfPlainText } from './tables-of-plain-text'
import { tablesOfXmlRows } from './tables-of-xml-rows'
import { TRUNCATION_LINE } from './truncation-line'
import { withUnparsedLines } from './with-unparsed-lines'

/**
 * Finds every table in a text: in rows of XML, in JSON, or in lines that a
 * delimiter splits into cells.
 *
 * It is the first stage of the pipeline, and the reading of roles takes its
 * tables. A cut text gives one placeholder, `isCut`: its rows cannot be
 * trusted. Only JSON says that it is a series.
 *
 * @param rawText the text as it came, with its invisible codes
 * @param needsSeries whether tables with no series among them, the
 * placeholder of a cut part included, count as none and stay uncleaned
 * @param maySpanLines whether JSON values that each span lines are read, here
 * and in a text inside
 * @param chartedColumns what gives the columns of a table that the chart needs:
 * each table beside JSON then states how many records with them are in no
 * table. Where it is not given, only lines that do not parse are counted
 * @returns the tables found, or the one placeholder of a cut text
 */
export function tablesOfText(
  rawText: string,
  needsSeries = false,
  maySpanLines = false,
  chartedColumns?: (table: Casting.Table) => string[],
): Casting.Table[] {
  const text = rawText
    .replace(Patterns.INVISIBLE_CODES, '')
    .replaceAll('\r\n', '\n')

  const hasCutMark = TRUNCATION_LINE.test(text)

  if (hasCutMark) {
    return [cutTable()]
  }

  const xmlTables = tablesOfXmlRows(text)

  if (xmlTables.length > 0) {
    return needsSeries ? [] : Texts.cleanDeep(xmlTables)
  }

  const { values, unparsedLines, unreadText } = jsonValuesIn(text, maySpanLines)

  if (values.length === 0) {
    return needsSeries ? [] : Texts.cleanDeep(tablesOfPlainText(text))
  }

  const areRows = isOneTable(values)
  // A text inside is read whole: its table may stand beside a series.
  const ofText = (innerText: string): Casting.Table[] =>
    tablesOfText(innerText, false, maySpanLines, chartedColumns)
  const tablesOfValues = areRows
    ? [tablesOfJson(values, ofText, { source: Words.JSON_LINES_SOURCE })]
    : values.map(value => tablesOfJson(value, ofText))
  const tables = tablesOfValues.flat()
  // A value that gives no table may hold a row: the chart's note counts it.
  const valuesLeftOut = maySpanLines
    ? Lists.countOf(tablesOfValues, found => found.length === 0)
    : 0
  // So may a record that gives at most a table of something inside it.
  const holdsTheColumns = (table: Casting.Table): boolean =>
    chartedColumns === undefined ||
    chartedColumns(table).every(column => table.columns.includes(column))
  const areUsed = tablesOfValues.map(found => found.some(holdsTheColumns))
  const unusedValues = values.filter(
    (value, index) => Json.isRecord(value) && !areUsed[areRows ? 0 : index],
  )
  const recordsBeside = recordsLeftOut(
    [unreadText, ...unusedValues.map(value => JSON.stringify(value))],
    chartedColumns,
  )
  const isUnwanted = needsSeries && !tables.some(table => table.isSeries)

  return isUnwanted
    ? []
    : Texts.cleanDeep(
        tables.map(
          withUnparsedLines(unparsedLines + valuesLeftOut, recordsBeside),
        ),
      )
}
