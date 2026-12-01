import Patterns from '../../patterns'
import { CURRENCY_MULTIPLES } from '../currency-multiples'

/**
 * A letter counts in its own case, a word in any, but for what may be a code
 * (`$100 MN`, pesos) or, after a space, a unit (`$500 tn`, a tonne).
 *
 * @param word the letters after an amount of money, up to any rate
 * @param isGlued whether no space comes before them
 * @returns what they multiply the amount by, where that is known
 */
export function currencyMultipleOf(
  word: string,
  isGlued: boolean,
): number | undefined {
  const isNoMultiple =
    Patterns.CODE_IN_CAPITALS.test(word) ||
    (!isGlued && Patterns.MULTIPLE_IF_GLUED.test(word))

  return isNoMultiple
    ? undefined
    : (CURRENCY_MULTIPLES.get(word) ??
        CURRENCY_MULTIPLES.get(word.toLowerCase()))
}
