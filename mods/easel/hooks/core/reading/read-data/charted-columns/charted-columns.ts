import type CoreCall from '../../../call'
import Casting from '../../../casting'
import { namesOf } from '../candidate-tables'

/**
 * The columns that a chart draws, those that the call leaves out included.
 *
 * @param request the chart that was asked for
 * @returns what gives them for a table. Where no chart can be made of it, they
 * are the ones that the call names, or else all
 */
export const chartedColumns =
  (request: CoreCall.ChartRequest) =>
  (table: Casting.Table): string[] => {
    const roles = Casting.rolesOf(table, request)

    if (!('code' in roles)) {
      return [roles.x, ...roles.y, ...roles.by]
    }

    const names = namesOf(request)

    return names.length > 0
      ? names.map(name => Casting.columnNamed(table, name))
      : table.columns
  }
