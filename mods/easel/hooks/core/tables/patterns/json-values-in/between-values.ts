/**
 * The line ends between two JSON values. Inside a value a comma stands there,
 * and no string holds a bare line end.
 */
export const BETWEEN_VALUES = /(?<=[\]}])[^\S\n]*\n\s*(?=[[{])/
