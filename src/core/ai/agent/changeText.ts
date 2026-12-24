// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/** find === '' adds `replace` at the end of the note. */
export interface NoteChange { noteId: string; find: string; replace: string; reason: string; near?: Near }
/** The text on each side of a change when it was made, to tell its place from the same words elsewhere. */
export interface Near { before: string; after: string }
/** What an applied change did to the text, so it can be put back. */
export interface TextEdit { at: number; from: string; to: string; near?: Near }
export type Fit = { state: 'fits'; edit: TextEdit } | { state: 'already' } | { state: 'outdated' }

export const NEAR = 20

const nearOf = (content: string, at: number, end: number): Near =>
  ({ before: content.slice(Math.max(0, at - NEAR), at), after: content.slice(end, end + NEAR) })

const samePrefix = (a: string, b: string): number => {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}
const reversed = (s: string) => s.split('').reverse().join('')

/** Where `text` stands among enough of the words it had around it; -1 = nowhere, or in more than one place. */
function placeOf(content: string, text: string, near: Near): number {
  const around = near.before.length + near.after.length
  if (!around) return content === text ? 0 : -1
  let place = -1
  for (let i = content.indexOf(text); i >= 0; i = content.indexOf(text, i + 1)) {
    const now = nearOf(content, i, i + text.length)
    const same = samePrefix(reversed(near.before), reversed(now.before)) + samePrefix(near.after, now.after)
    if (same < Math.min(NEAR / 2, around)) continue
    if (place >= 0) return -1
    place = i
  }
  return place
}

const trimEnd = (s: string) => s.replace(/\n+$/, '')

/** `replace` is never empty: a change always leaves text that undo can find. */
export function fitChange(content: string, c: Pick<NoteChange, 'find' | 'replace' | 'near'>): Fit {
  const { find, replace, near } = c
  if (!find) {
    const body = trimEnd(content)
    const added = trimEnd(replace)
    if (body === added || body.endsWith(`\n\n${added}`)) return { state: 'already' }
    const at = body.length
    return { state: 'fits', edit: { at, from: content.slice(at), to: (at ? '\n\n' : '') + replace, near: nearOf(content, at, content.length) } }
  }
  const found = countOf(content, find)
  const made = near ? placeOf(content, replace, near) >= 0 : countOf(content, replace) === 1
  // A replacement holding the original: every match is one of its own, so changing it would double it.
  if (replace.includes(find) && countOf(content, replace) === 1 && found === countOf(replace, find)) return { state: made ? 'already' : 'outdated' }
  // Elsewhere the same new words prove nothing, so without the text around them this is not "already".
  if (found !== 1) return { state: near && made && !found ? 'already' : 'outdated' }
  const at = content.indexOf(find)
  return { state: 'fits', edit: { at, from: find, to: replace, near: nearOf(content, at, at + find.length) } }
}

export function applyEdit(content: string, e: TextEdit): string {
  return content.slice(0, e.at) + e.to + content.slice(e.at + e.from.length)
}

/** null = the new text is no longer there, or can't be told apart */
export function undoEdit(content: string, e: TextEdit): string | null {
  // Already put back by hand: the old text holds the new one, so it would be found again.
  if (e.from.includes(e.to) && content.includes(e.from)) return null
  let at = e.at
  if (!content.startsWith(e.to, at)) {
    // Text added at the end has only its own words to go by: what stood before it may be undone already.
    const added = !trimEnd(e.from)
    at = added ? (countOf(content, e.to) === 1 ? content.indexOf(e.to) : -1) : e.near ? placeOf(content, e.to, e.near) : -1
    if (at < 0) return null
  }
  return applyEdit(content, { at, from: e.to, to: e.from })
}

/** occurrences of `needle`, overlapping ones included */
export function countOf(content: string, needle: string): number {
  let n = 0
  if (needle) for (let i = content.indexOf(needle); i >= 0; i = content.indexOf(needle, i + 1)) n++
  return n
}

/** same start and end cut off, for highlighting */
export function changedPart(from: string, to: string): { start: string; from: string; to: string; end: string } {
  const max = Math.min(from.length, to.length)
  let p = 0
  while (p < max && from[p] === to[p]) p++
  // Never cut a surrogate pair in two.
  if (/[\uD800-\uDBFF]/.test(from.charAt(p - 1))) p--
  let s = 0
  while (s < max - p && from[from.length - 1 - s] === to[to.length - 1 - s]) s++
  if (/[\uDC00-\uDFFF]/.test(from.charAt(from.length - s))) s--
  return {
    start: from.slice(0, p),
    from: from.slice(p, from.length - s),
    to: to.slice(p, to.length - s),
    end: from.slice(from.length - s),
  }
}

/** bidi controls, zero-width and other unseen characters, and controls except \n and \t become \u{XXXX} */
export function showHidden(text: string): string {
  return text.replace(
    /(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029]/gu,
    ch => `\\u{${ch.codePointAt(0)!.toString(16).toUpperCase()}}`,
  )
}
