import Patterns from '../../patterns'
import type Types from '../../types'
import { unread } from '../../unread'

/**
 * A number below what a double holds becomes zero, though it was not written
 * as one: `1e-400`.
 *
 * @param read what the digits were read as
 * @param digits the digits as written, with no exponent
 * @returns the reading as it was, or that the number is too small
 */
export function unlessUnderflowed(
  read: Types.NumberRead,
  digits: string,
): Types.NumberRead {
  const isUnderflowed =
    read.kind === 'number' &&
    read.value === 0 &&
    Patterns.NONZERO_DIGIT.test(digits)

  return isUnderflowed ? unread('too small') : read
}
