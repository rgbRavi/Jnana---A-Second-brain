// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/** find === '' adds `replace` at the end of the note. */
export interface NoteChange { noteId: string; find: string; replace: string; reason: string }
/** What an applied change did to the text, so it can be put back. */
export interface TextEdit { at: number; from: string; to: string }
export type Fit = { state: 'fits'; edit: TextEdit } | { state: 'already' } | { state: 'outdated' }

const trimEnd = (s: string) => s.replace(/\n+$/, '')

/** `replace` is never empty: a change always leaves text that undo can find. */
export function fitChange(content: string, c: Pick<NoteChange, 'find' | 'replace'>): Fit {
  const { find, replace } = c
  if (!find) {
    const body = trimEnd(content)
    const added = trimEnd(replace)
    if (body === added || body.endsWith(`\n\n${added}`)) return { state: 'already' }
    const at = body.length
    return { state: 'fits', edit: { at, from: content.slice(at), to: (at ? '\n\n' : '') + replace } }
  }
  const found = countOf(content, find)
  const once = countOf(content, replace) === 1
  // A replacement holding the original: made already if every match is one of its own.
  if (once && replace.includes(find) && found === countOf(replace, find)) return { state: 'already' }
  if (found !== 1) return { state: once && !found ? 'already' : 'outdated' }
  const at = content.indexOf(find)
  return { state: 'fits', edit: { at, from: find, to: replace } }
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
    if (countOf(content, e.to) !== 1) return null
    at = content.indexOf(e.to)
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

/** bidi controls, zero-width characters and other controls except \n and \t become \u{XXXX} */
export function showHidden(text: string): string {
  return text.replace(
    /(?![\n\t])[\p{Cc}\u061C\u200B-\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/gu,
    ch => `\\u{${ch.charCodeAt(0).toString(16).toUpperCase()}}`,
  )
}
