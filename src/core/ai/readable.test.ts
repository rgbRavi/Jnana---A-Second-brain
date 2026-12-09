// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { pageFromHtml } from './readable'

const para = (s: string) => `<p>${s} ${'More body text about attention. '.repeat(8)}</p>`
const ARTICLE = `<html><head><title>Attention | Blog</title></head><body>
  <nav><a href="/">Home</a> <a href="/about">About</a></nav>
  <article><h1>Attention is all you need</h1>
    ${para('The <a href="https://x.y/paper">Transformer</a> uses <strong>self-attention</strong> only.')}
    <h2>Why it works</h2><ul><li>Parallel</li><li>Long range</li></ul>
    ${para('Second paragraph.')}
    <script>window.evil = 1</script><img src="x" onerror="window.evil = 2"></article>
  <footer>© 2026 Cookie banner</footer></body></html>`

describe('pageFromHtml', () => {
  it('keeps the article as Markdown with headings and lists, drops chrome', () => {
    const p = pageFromHtml(ARTICLE, 'https://blog.example/a')
    expect(p.url).toBe('https://blog.example/a')
    expect(p.title).toMatch(/Attention/)
    expect(p.text).toMatch(/^## Why it works$/m)
    expect(p.text).toMatch(/^-\s+Parallel$/m)
    expect(p.text).not.toMatch(/Home|Cookie banner|window\.evil/)
  })

  it('writes links and emphasis as plain text so quotes still match', () => {
    const p = pageFromHtml(ARTICLE, 'https://blog.example/a')
    expect(p.text).toContain('The Transformer uses self-attention only.')
    expect(p.text).not.toContain('](')
    expect(p.text).not.toContain('**')
  })

  it('does not escape Markdown characters in page text', () => {
    const p = pageFromHtml(`<html><body><article>${para('Call snake_case_fn with *args [1].')}</article></body></html>`, 'https://a.b')
    expect(p.text).toContain('Call snake_case_fn with *args [1].')
  })

  it('writes inline code as plain text so quotes still match', () => {
    const p = pageFromHtml(`<html><body><article>${para('Call <code>map()</code> on the array.')}</article></body></html>`, 'https://a.b')
    expect(p.text).toContain('Call map() on the array.')
  })

  it('keeps pages whose whole body sits inside a form (ASP.NET WebForms)', () => {
    const page = `<html><body><form action="/x"><input name="q" value="secret"><div>${'Course syllabus for linear algebra. '.repeat(12)}</div></form></body></html>`
    const p = pageFromHtml(page, 'https://uni.example/course')
    expect(p.text).toContain('Course syllabus for linear algebra.')
    expect(p.text).not.toContain('secret')
  })

  it('falls back to the body text when the page is not an article', () => {
    const list = `<html><body><nav>Menu</nav><div>${'Result snippet about transformers. '.repeat(12)}</div></body></html>`
    const p = pageFromHtml(list, 'https://search.example/?q=t')
    expect(p.text.length).toBeGreaterThanOrEqual(200)
    expect(p.text).not.toContain('Menu')
  })

  it('caps the text at 200 000 characters', () => {
    const huge = `<html><body><article>${para('x'.repeat(250_000))}</article></body></html>`
    expect(pageFromHtml(huge, 'https://a.b').text.length).toBeLessThanOrEqual(200_000)
  })
})
