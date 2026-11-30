/**
 * How long git may take to say its address, since the call waits for it.
 */
export const GIT_TIMEOUT_MS = 2_000

/**
 * A name, `@` and a dotted domain, so that no scrap such as `a@b` is looked for
 * in every text.
 */
export const ADDRESS_SHAPE =
  /^[^\s@<>]{1,64}@(?:[^\s@<>.]{1,63}\.){1,8}[^\s@<>.]{2,63}$/

/**
 * An address that reaches nobody.
 */
export const NO_REPLY = /no-?reply@|@users\.noreply\.github\.com$/i

/**
 * What git is told its repository is, so that it looks for none. No folder can
 * stand there: `/dev/null` holds none, and Windows, where that path could be
 * made, cancels it against the `..` and is left with a name it forbids.
 */
export const NO_REPOSITORY = '/dev/null/../../|'

/**
 * A line of git's settings that gives an address, in any section, less its
 * quotes and comment.
 */
export const EMAIL_LINE = /^[ \t]*email[ \t]*=[ \t]*"?([^\s"#;]+)/gim

/**
 * How many such lines count, from the end, since each address is looked for in
 * every text.
 */
export const MOST_EMAIL_LINES = 4
