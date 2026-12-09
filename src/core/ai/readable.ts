// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { Readability } from '@mozilla/readability'
import TurndownService from 'turndown'
import type { PageText } from './web'

/** Cap on extracted page text (quizzes, rechecks, chat web context, agent `read_page`). */
export const PAGE_MAX_CHARS = 200_000

/** Below this, Readability's "article" is treated as a miss and the whole body is used. */
const MIN_ARTICLE_CHARS = 200

/** Page chrome dropped before extraction (Readability keeps `<nav>` on pages it can't classify). */
// Form controls, not `form`: ASP.NET WebForms pages wrap the whole body in one.
const CHROME = 'script, style, noscript, svg, nav, header, footer, template, iframe, input, select, textarea, button'

const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' })
// A rule, not `remove()`: CommonMark's image rule outranks removals.
const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'IMG', 'SVG', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'])
turndown.addRule('dropMedia', { filter: (node) => DROP.has(node.nodeName.toUpperCase()), replacement: () => '' })
// Quote and citation checks match the model's quotes against this text, so links and
// emphasis become their plain text, and page characters are never backslash-escaped.
turndown.addRule('plainLinks', { filter: 'a', replacement: (content) => content })
turndown.addRule('plainEmphasis', { filter: ['strong', 'b', 'em', 'i'], replacement: (content) => content })
turndown.addRule('plainInlineCode', {
  filter: (node) => node.nodeName === 'CODE' && node.parentNode?.nodeName !== 'PRE',
  replacement: (content) => content,
})
turndown.escape = (s: string) => s

/**
 * Readable Markdown of a fetched page. The HTML is untrusted: it is parsed into an inert
 * `DOMParser` document (no scripts run, nothing loads) and never attached to the live DOM.
 */
export function pageFromHtml(html: string, url: string): PageText {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.body.querySelectorAll(CHROME).forEach((el) => el.remove())
  const article = new Readability(doc.cloneNode(true) as Document).parse()
  let markdown: string
  if (article?.content && (article.textContent ?? '').trim().length >= MIN_ARTICLE_CHARS) {
    markdown = turndown.turndown(article.content)
  } else {
    markdown = turndown.turndown(doc.body)
  }
  return {
    url,
    title: (article?.title || doc.title || '').trim(),
    text: markdown.replace(/\n{3,}/g, '\n\n').trim().slice(0, PAGE_MAX_CHARS),
  }
}
