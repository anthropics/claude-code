/**
 * A record as its brackets and keys tell it, whether or not it parses: the keys
 * it holds itself, and the records inside it.
 */
export type TextRecord = { keys: Set<string>; inside: TextRecord[] }
