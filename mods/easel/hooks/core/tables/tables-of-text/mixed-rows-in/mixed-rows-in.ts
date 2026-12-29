import type Casting from '../../../casting'
import Json from '../../../json'
import { tablesOfRecords } from '../tables-of-json/tables-of-records'

/**
 * Finds the records that are rows though their keys differ: an optional field,
 * or a record of another kind beside them.
 *
 * @param values the JSON values found in a text
 * @param chartedColumns what gives the columns that the chart needs, the one
 * of its x axis first
 * @returns the records with a value for that axis, or none where there is only
 * one
 */
export function mixedRowsIn(
  values: unknown[],
  chartedColumns: (table: Casting.Table) => string[],
): object[] {
  const rows = values.filter(Json.isRecord).filter(record =>
    tablesOfRecords([record], '').some(table => {
      const xIndex = table.columns.indexOf(chartedColumns(table)[0] ?? '')

      return (table.rows[0]?.[xIndex] ?? null) !== null
    }),
  )

  return rows.length > 1 ? rows : []
}
