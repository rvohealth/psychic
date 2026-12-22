// C0 and C1 controls, line and paragraph separators, and the bidirectional
// text controls (marks, embeddings, overrides and isolates), which can make a
// log line read differently from what it holds
// eslint-disable-next-line no-control-regex
const ESCAPED_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g

/**
 * @internal
 *
 * Prepares text an error message echoes from a request or a response (a key
 * the client sent, a key in the response data) for a log: escapes control
 * characters, line separators and bidirectional text controls as `\uXXXX`,
 * so the text cannot add a line or a terminal control sequence to the log or
 * reorder how it reads, then cuts it to `maxLength` characters, marking a cut
 * with `…`. Not exported.
 */
export default function escapeAndTruncate(text: string, maxLength: number) {
  const escaped = text.replace(ESCAPED_CHARACTERS, char => {
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  })
  return truncate(escaped, maxLength)
}

/**
 * @internal
 *
 * Cuts text that is already escaped to `maxLength` characters, marking a cut
 * with `…`. A cut inside a `\uXXXX` escape leaves fewer than four hex digits
 * before the `…`, which cannot be read as a different escape. Not exported.
 */
export function truncate(text: string, maxLength: number) {
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text
}
