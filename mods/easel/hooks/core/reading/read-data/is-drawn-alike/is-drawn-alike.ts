import type CoreCall from '../../../call'
import Casting from '../../../casting'
import type Types from '../../types'
import { dataOf } from '../data-of'

/**
 * One more row can turn bars into a line, or split a line into lone points.
 *
 * @param fullTable the table with more rows, which can be drawn
 * @param table the table without them
 * @param request the chart that was asked for
 * @param clock the zone and the time of the call
 * @returns whether it is drawn as the other is, if that can be drawn
 */
export function isDrawnAlike(
  fullTable: Casting.Table,
  table: Casting.Table,
  request: CoreCall.ChartRequest,
  clock: Types.CallClock,
): boolean {
  const data = dataOf(table, request, clock)
  const [fullRoles, roles] = [fullTable, table].map(read =>
    JSON.stringify(Casting.rolesOf(read, request)),
  )

  return data.kind === 'data'
    ? fullRoles === roles
    : data.problem.fitsBars !== true
}
