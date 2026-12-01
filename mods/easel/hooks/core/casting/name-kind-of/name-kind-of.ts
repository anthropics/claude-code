import Cells from '../../cells'
import { cellKindOf } from '../cell-kind-of'
import type Types from '../types'
import { hasWordMultiple } from './has-word-multiple'

/**
 * Over numbers, what is not read for a reason only a number has is no name:
 * `1e-30`. What is too large may be one: `12e4567` is a hash too. So may
 * `$1m`, but not over `$9bn`.
 *
 * @param column the first row's cell, over the cells beneath it
 * @returns the kind that cell counts as
 */
export function nameKindOf(column: Types.Column): Types.CellKind {
  const kind = cellKindOf(column.name)
  const numbers = column.cellsByKind.get('number') ?? []
  const isTextOverNumbers = kind === 'text' && numbers.length > 0

  if (!isTextOverNumbers) {
    return kind
  }

  const read = Cells.readNumber(column.name)
  const hasReasonOfANumber =
    read.kind === 'unread' && !['not a number', 'too large'].includes(read.why)

  const isReadAsDeclared = true
  const declared = Cells.readNumber(column.name, isReadAsDeclared)
  const isUnclearAmount =
    numbers.some(hasWordMultiple) &&
    declared.kind === 'unread' &&
    declared.why === 'unclear multiple'

  return hasReasonOfANumber || isUnclearAmount ? 'number' : kind
}
