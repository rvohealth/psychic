// Plain decimal numeric string: optional sign, digits with an optional
// fractional part (or a bare fractional part), and an optional decimal
// exponent. Deliberately excludes hex/octal/binary literals and the
// "Infinity"/"NaN" keywords that `Number()` would otherwise accept.
const decimalNumberRegexp = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

/**
 * @internal
 *
 * The number a text writes out as a plain decimal, and undefined for any other
 * text: a blank one, a hex/octal/binary form ("0x10"), the literals
 * "Infinity"/"NaN", and a magnitude that overflows to Infinity ("1e999"), all
 * of which `Number()` would otherwise silently coerce.
 *
 * It decides what counts as a number both for `Params.cast` and for the values
 * of a form. Surrounding space is the caller's to trim.
 */
export default function decimalNumber(text: string): number | undefined {
  const number = Number(text)
  return decimalNumberRegexp.test(text) && Number.isFinite(number) ? number : undefined
}
