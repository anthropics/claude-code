import type CoreCall from '../../../call'
import Casting from '../../../casting'
import Cells from '../../../cells'
import Tables from '../../../tables'

/**
 * In a log, only some records hold the number to chart. With a time in each,
 * the others would cut the line into dashes, and tell of missing samples.
 *
 * An x that holds names has no gaps, whatever form was asked for: it is drawn
 * as bars. Nor is an empty cell in a table of text the mark of another kind of
 * row.
 *
 * @param table one table that holds every name
 * @param request the chart that was asked for
 * @returns whether its rows are records, and one with a time lacks a number
 */
export function leavesGapsOverTime(
  table: Casting.Table,
  request: CoreCall.ChartRequest,
): boolean {
  const roles = Casting.rolesOf(table, request)
  const isOverTime =
    table.source === Tables.JSON_LINES_SOURCE &&
    'form' in roles &&
    roles.form !== 'bars'

  if (!isOverTime) {
    return false
  }

  const xIndex = table.columns.indexOf(roles.x)
  const yIndexes = roles.y.map(name => table.columns.indexOf(name))
  const isNumber = (cell: Cells.Cell | undefined): boolean =>
    Cells.readNumber(cell ?? null, request.y !== undefined).kind === 'number'

  return table.rows.some(
    row =>
      Cells.readTime(row[xIndex] ?? null).kind === 'time' &&
      !yIndexes.every(index => isNumber(row[index])),
  )
}
