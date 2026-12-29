import type Casting from '../../../casting'

/**
 * A row that came more often, or less, would change a sum or a mean.
 *
 * @param fullTable the table that may take the place of the other
 * @param table the table that may lack rows
 * @returns whether the first holds each row of the second as often as it does,
 * and other rows too
 */
export function completes(
  fullTable: Casting.Table,
  table: Casting.Table,
): boolean {
  const fullCounts = rowCounts(fullTable)

  return (
    fullTable.rows.length > table.rows.length &&
    [...rowCounts(table)].every(([row, count]) => fullCounts.get(row) === count)
  )
}

/** By name, with no empty cell: a column that only one has makes no difference. */
function rowCounts({ columns, rows }: Casting.Table): Map<string, number> {
  const counts = new Map<string, number>()

  for (const row of rows) {
    const key = columns
      .flatMap((column, index) => {
        const cell = row[index] ?? null

        return cell === null ? [] : [JSON.stringify([column, cell])]
      })
      .toSorted()
      .join()

    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  return counts
}
