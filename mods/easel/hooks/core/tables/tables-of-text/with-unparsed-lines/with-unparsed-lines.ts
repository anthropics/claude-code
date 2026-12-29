import type Casting from '../../../casting'

/**
 * States on a table how many lines or values of its text are in no table.
 *
 * To a count that the table states itself, as one of a text inside does, only
 * the records that belong beside it are added.
 *
 * @param unparsedLines how many lines or values gave no table
 * @param recordsBeside counts the records that could be rows of a table
 * @returns the step from a table to the same table with the count
 */
export const withUnparsedLines =
  (unparsedLines: number, recordsBeside: (table: Casting.Table) => number) =>
  (table: Casting.Table): Casting.Table => ({
    ...table,
    unparsedLines:
      table.unparsedLines === undefined
        ? Math.max(unparsedLines, recordsBeside(table))
        : table.unparsedLines + recordsBeside(table),
  })
