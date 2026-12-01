import Cells from '../../../cells'

/**
 * Tells money whose multiple is spelled in more than a letter: `$9bn`.
 *
 * @param cell what the table holds in one place
 * @returns whether it is such an amount
 */
export function hasWordMultiple(cell: Cells.Cell): boolean {
  const groups = Cells.NUMBER_PATTERN.exec(String(cell).trim())?.groups
  const [word = ''] = (groups?.suffix ?? '').split('/')

  return (
    groups?.currency !== undefined &&
    word.length > 1 &&
    Cells.currencyMultipleOf(word, groups.space === '') !== undefined
  )
}
