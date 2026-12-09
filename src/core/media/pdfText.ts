// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { assetUrl } from '../notes'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

// A PDF's extracted text never changes; cache by filename so a re-index or a
// second import of the same file skips the parse.
const pageCache = new Map<string, string[]>()
const inFlight = new Map<string, Promise<string[]>>()

/**
 * The text of each page of a stored PDF asset, in page order (index 0 = page 1;
 * a page with no text layer is ''). A scanned PDF gives all '' — that needs OCR.
 */
export function extractPdfPages(filename: string): Promise<string[]> {
  const cached = pageCache.get(filename)
  if (cached) return Promise.resolve(cached)
  const existing = inFlight.get(filename)
  if (existing) return existing

  const task = pdfjsLib
    .getDocument(assetUrl(filename))
    .promise.then(async (pdf) => {
      const pages: string[] = []
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i)
        const content = await page.getTextContent()
        pages.push(content.items.map((it) => (it as { str?: string }).str ?? '').join(' '))
      }
      pageCache.set(filename, pages)
      return pages
    })
    .finally(() => {
      inFlight.delete(filename)
    })

  inFlight.set(filename, task)
  return task
}

/** All page text of a stored PDF asset as one string ('' for a scanned PDF). */
export async function extractPdfText(filename: string): Promise<string> {
  const pages = await extractPdfPages(filename)
  return pages
    .filter((p) => p.trim())
    .join('\n\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
}
