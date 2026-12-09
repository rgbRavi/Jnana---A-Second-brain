// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

/** A hyperlink on a PDF page. `rect` is in PDF point space; exactly one of
 *  `url` (external) / `dest` (internal: named or explicit destination) is set. */
export interface PdfLink {
  rect: [number, number, number, number]
  url?: string
  dest?: unknown
}

export async function getPageLinks(page: PDFPageProxy): Promise<PdfLink[]> {
  const anns = await page.getAnnotations({ intent: 'display' })
  return anns
    .filter((a) => a.subtype === 'Link' && (a.url || a.dest))
    .map((a) => (a.url ? { rect: a.rect, url: a.url as string } : { rect: a.rect, dest: a.dest }))
}

/** 1-based page an internal link points at, or null if it can't be resolved.
 *  `dest` is a named destination (string) or an explicit array whose first
 *  entry is a page ref object or a 0-based page index. */
export async function resolveLinkPage(
  pdf: Pick<PDFDocumentProxy, 'getDestination' | 'getPageIndex'>,
  dest: unknown,
): Promise<number | null> {
  try {
    const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
    if (!Array.isArray(explicit) || explicit.length === 0) return null
    const target = explicit[0]
    const index = typeof target === 'number' ? target : await pdf.getPageIndex(target)
    return index + 1
  } catch {
    return null
  }
}
