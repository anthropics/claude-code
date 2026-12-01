import Limits from '../../limits'

/**
 * Here `B` is a billion, not bytes: `$1.2B`. A word is listed in lower case.
 */
export const CURRENCY_MULTIPLES: ReadonlyMap<string, number> = new Map(
  Object.entries({
    k: Limits.THOUSAND,
    K: Limits.THOUSAND,
    M: Limits.MILLION,
    B: Limits.BILLION,
    T: Limits.TRILLION,
    thousand: Limits.THOUSAND,
    thousands: Limits.THOUSAND,
    mln: Limits.MILLION,
    million: Limits.MILLION,
    millions: Limits.MILLION,
    bn: Limits.BILLION,
    bln: Limits.BILLION,
    billion: Limits.BILLION,
    billions: Limits.BILLION,
    tn: Limits.TRILLION,
    trn: Limits.TRILLION,
    trillion: Limits.TRILLION,
    trillions: Limits.TRILLION,
  }),
)
