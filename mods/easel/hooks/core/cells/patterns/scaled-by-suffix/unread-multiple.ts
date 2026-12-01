/**
 * After a money sign, what may multiply the amount by a size left to guess.
 */
export const UNREAD_MULTIPLE = new RegExp(
  String.raw`^(?:[mbtg]|mm|[mb]l?n|tr?n|mill?|mio|mrd|tsd|bil|trill?|` +
    String.raw`lakhs?|lacs?|crores?|cr|(?:m|b|tr)illi[ao][a-z]*|` +
    String.raw`mlr?d|[mb]illones|mili(?:on[ei]|ard[oi])|milj(?:oen|ard))$`,
  'i',
)
