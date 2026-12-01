import Cells from '../../cells'
import { cellKindOf } from '../cell-kind-of'
import type Types from '../types'

/**
 * Over numbers, what is not read for a reason only a number has is no name:
 * `1e-30`. What is too large may be one: `12e4567` is a hash too.
 *
 * @param column the first row's cell, over the cells beneath it
 * @returns the kind that cell counts as
 */
export function nameKindOf(column: Types.Column): Types.CellKind {
  const kind = cellKindOf(column.name)
  const isTextOverNumbers = kind === 'text' && column.cellsByKind.has('number')

  if (!isTextOverNumbers) {
    return kind
  }

  const read = Cells.readNumber(column.name)
  const hasReasonOfANumber =
    read.kind === 'unread' && !['not a number', 'too large'].includes(read.why)

  return hasReasonOfANumber ? 'number' : kind
}
