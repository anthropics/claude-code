import type Casting from '../../../casting'
import Lists from '../../../lists'
import type Types from '../../types'
import { recordsIn } from './records-in'

/**
 * Counts the records of a text that no table holds, however they are written:
 * over several lines, between other words or not even as JSON that parses. A
 * record is told by the keys of the columns that the chart needs.
 *
 * @param unusedTexts the parts of the text that no table holds
 * @param chartedColumns what gives those columns for a table; where it is not
 * given nothing is counted
 * @returns what counts them beside a table of the text
 */
export function recordsLeftOut(
  unusedTexts: string[],
  chartedColumns: ((table: Casting.Table) => string[]) | undefined,
): (table: Casting.Table) => number {
  if (chartedColumns === undefined) {
    return () => 0
  }

  // By key: a text can hold thousands of records and tables.
  const recordsOfKey = new Map<string, Set<Types.TextRecord>>()
  const counts = new Map<string, number>()

  for (const record of unusedTexts.flatMap(recordsIn)) {
    for (const key of keysIn(record)) {
      recordsOfKey.set(key, (recordsOfKey.get(key) ?? new Set()).add(record))
    }
  }

  const countOf = (columns: string[]): number => {
    const keysOfColumns = columns.map(keysOfColumn)
    const sizeOf = (keys: string[]): number =>
      Lists.sumOf(keys.map(key => recordsOfKey.get(key)?.size ?? 0))
    const records = keysOfColumns
      .toSorted((left, right) => sizeOf(left) - sizeOf(right))
      .slice(0, 1)
      .flat()
      .flatMap(key => [...(recordsOfKey.get(key) ?? [])])

    return Lists.sumOf(
      Lists.distinct(records).map(record => countHolding(record, keysOfColumns)),
    )
  }

  return table => {
    const columns = chartedColumns(table)
    const columnsKey = JSON.stringify(columns)
    const count = counts.get(columnsKey) ?? countOf(columns)

    counts.set(columnsKey, count)

    return count
  }
}

/** A record inside a counted one is a part of it. */
function countHolding(
  record: Types.TextRecord,
  keysOfColumns: string[][],
): number {
  const holdsAll = keysOfColumns.every(keys =>
    keys.some(key => record.keys.has(key)),
  )

  return holdsAll
    ? 1
    : Lists.sumOf(
        record.inside.map(inner => countHolding(inner, keysOfColumns)),
      )
}

const keysOfColumn = (column: string): string[] => [
  column,
  column.split('.', 1)[0] ?? '',
]

function keysIn(record: Types.TextRecord): string[] {
  return [...record.keys, ...record.inside.flatMap(keysIn)]
}
