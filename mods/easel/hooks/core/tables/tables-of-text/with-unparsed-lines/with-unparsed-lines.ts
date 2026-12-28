import type Casting from '../../../casting'

/**
 * States on a table how many lines or values of its text are in no table.
 *
 * A count the table states itself wins over the one given here.
 *
 * @param unparsedLines the count of what was left out
 * @returns the step from a table to the same table with the count
 */
export const withUnparsedLines =
  (unparsedLines: number) =>
  (table: Casting.Table): Casting.Table => ({ unparsedLines, ...table })
