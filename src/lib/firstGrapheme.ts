// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/** Keep only the first user-perceived character, so an icon is one emoji even
 *  when several are typed or pasted (a ZWJ family emoji is one grapheme). */
export function firstGrapheme(text: string): string {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const first = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)[Symbol.iterator]().next()
    return first.done ? '' : first.value.segment
  }
  return Array.from(text)[0] ?? ''
}
