import type Casting from '../../../casting'

/**
 * States on a table how many lines or values of its text are in no table.
 *
 * To a count that the table states itself, as one of a text inside does, only
 * what `countBeside` gives is added.
 *
 * @param unparsedLines how many lines or values gave no table
 * @param countBeside counts what stands beside a table and could be its rows
 * @returns the step from a table to the same table with the count
 */
export const withUnparsedLines =
  (unparsedLines: number, countBeside: (table: Casting.Table) => number) =>
  (table: Casting.Table): Casting.Table => ({
    ...table,
    unparsedLines:
      table.unparsedLines === undefined
        ? Math.max(unparsedLines, countBeside(table))
        : table.unparsedLines + countBeside(table),
  })
