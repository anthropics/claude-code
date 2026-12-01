import { checkedMagnitude } from '../checked-magnitude'
import Patterns from '../patterns'
import type Types from '../types'
import { unread } from '../unread'
import { currencyMultipleOf } from './currency-multiple-of'
import { scaledByUnit } from './scaled-by-unit'

/**
 * An unknown ending is the unit (`req/s`), or is dropped after a money sign,
 * unless it may be a multiple (`$450m`).
 *
 * @param value the number as written, before any multiple
 * @param suffix the letters after the number, '' for none
 * @param currency the money sign before the number, if any
 * @param isGlued whether no space comes before the letters
 * @returns the number in its base unit, or why it is not read
 */
export function scaledBySuffix(
  value: number,
  suffix: string,
  currency?: string,
  isGlued = true,
): Types.NumberRead {
  const hasNoCurrency = currency === undefined

  if (hasNoCurrency) {
    return scaledByUnit(value, suffix)
  }

  const [word = ''] = suffix.split('/')
  const multiple = currencyMultipleOf(word, isGlued)
  const isGuess =
    multiple === undefined &&
    value !== 0 &&
    Patterns.UNREAD_MULTIPLE.test(word) &&
    (isGlued || !Patterns.MULTIPLE_IF_GLUED.test(word))

  return isGuess
    ? unread('unclear multiple')
    : checkedMagnitude(value * (multiple ?? 1), currency)
}
