// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Which pages of a PDF to send as images for one question. A vision model reads
// figures, tables and layout that the extracted text loses, but each page image
// costs ~1k+ tokens, so chat sends only the pages the question needs:
//   1. pages it names ("page 4", "pages 2-5", "pp. 7")
//   2. pages holding a figure/table it names — the captioned page first
//   3. (a PDF sent with this message) pages sharing its distinctive words
//   4. (a PDF sent with this message, nothing above matched) the opening pages
// A PDF from earlier in the chat stops at 2, so a follow-up re-sends pages only
// when the user points at them.
// ponytail: word overlap, not embeddings; rank with the embedding index if
// keyword picks prove too weak.

const STOP = new Set(
  ('the and for with that this what which who whom whose from are was were how why does did about into than then ' +
    'them they their there these those your you can could would should please explain tell show give describe ' +
    'summarize summary paper pdf document page pages figure fig table its has have had not but all any more most ' +
    'some such only also use used using between over under again here where when will just like mean means our ' +
    'out one two this see read compare').split(' '),
)

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const PAGE_REF = /\b(?:pages?|pp?\.)\s*(\d+)(?:\s*(?:-|–|to)\s*(\d+))?/gi

function namedPages(question: string, count: number): number[] {
  const out: number[] = []
  for (const m of question.matchAll(PAGE_REF)) {
    const from = Number(m[1])
    const to = Math.min(Number(m[2] ?? m[1]), from + 50)
    for (let p = from; p <= to; p++) if (p >= 1 && p <= count) out.push(p)
  }
  return out
}

function figurePages(question: string, pages: string[]): number[] {
  const out: number[] = []
  for (const m of question.matchAll(/\b(fig(?:ure)?s?\.?|tables?)\s*(\d+)\b/gi)) {
    const label = m[1].toLowerCase().startsWith('fig') ? 'fig(?:ure)?\\.?' : 'table'
    const caption = new RegExp(`\\b${label}\\s*${m[2]}\\s*[:.]`, 'i')
    const mention = new RegExp(`\\b${label}\\s*${m[2]}\\b`, 'i')
    pages.forEach((t, i) => caption.test(t) && out.push(i + 1))
    pages.forEach((t, i) => mention.test(t) && out.push(i + 1))
  }
  return out
}

function wordPages(question: string, pages: string[]): number[] {
  const terms = [...new Set(question.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? [])].filter((w) => !STOP.has(w))
  const scores = new Array<number>(pages.length).fill(0)
  for (const term of terms) {
    const re = new RegExp(`\\b${escape(term)}\\b`, 'i')
    const hits = pages.map((t) => re.test(t))
    const df = hits.filter(Boolean).length
    // A word on most pages of a longer PDF picks nothing out.
    if (df === 0 || (pages.length >= 4 && df > pages.length / 2)) continue
    const weight = Math.log(1 + pages.length / df)
    hits.forEach((h, i) => h && (scores[i] += weight))
  }
  return scores
    .map((s, i) => ({ s, p: i + 1 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p - b.p)
    .map((x) => x.p)
}

/**
 * The 1-based pages of a PDF worth sending as images for `question`, best first
 * (uncapped). `pages` is each page's text; `fresh` is true when the PDF came with
 * this message rather than earlier in the chat.
 */
export function pagesForQuestion(question: string, pages: string[], fresh: boolean): number[] {
  const picked = [...namedPages(question, pages.length), ...figurePages(question, pages)]
  // Named pages that don't exist: send none rather than guessing.
  if (picked.length === 0 && question.match(PAGE_REF)) return []
  if (fresh && picked.length === 0) picked.push(...wordPages(question, pages))
  if (fresh && picked.length === 0) picked.push(...pages.map((_, i) => i + 1))
  return [...new Set(picked)]
}

/** Share `cap` slots across ranked lists by taking turns, keeping each list's order. */
export function shareRoundRobin(lists: number[][], cap: number): number[][] {
  const out: number[][] = lists.map(() => [])
  let taken = 0
  for (let round = 0; taken < cap; round++) {
    let any = false
    for (let i = 0; i < lists.length && taken < cap; i++) {
      if (round >= lists[i].length) continue
      out[i].push(lists[i][round])
      taken++
      any = true
    }
    if (!any) break
  }
  return out
}
