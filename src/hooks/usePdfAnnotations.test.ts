// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import type { Annotation } from '../types'
import { listPdfRefs } from './usePdfAnnotations'

const ann = (id: string, kind: string, position: string, content = '', mediaId = 'a.pdf'): Annotation =>
  ({ id, noteId: 'n', mediaId, kind, position, content, createdAt: 0 })

describe('listPdfRefs', () => {
  it("lists this PDF's reference pins in reading order with their names", () => {
    const refs = listPdfRefs([
      ann('low', 'pdf_ref', '{"page":2,"x":10,"y":100}'),
      ann('high', 'pdf_ref', '{"page":2,"x":10,"y":700}', 'Key figure'),
      ann('p1', 'pdf_ref', '{"page":1,"x":5,"y":50}'),
      ann('other', 'pdf_ref', '{"page":1,"x":5,"y":50}', '', 'b.pdf'),
      ann('hl', 'pdf_highlight', '{"page":1,"rect":[0,0,1,1]}'),
      ann('bad', 'pdf_ref', 'not json'),
    ], 'a.pdf')
    // PDF y grows upward, so the higher pin on a page comes first.
    expect(refs.map((r) => r.id)).toEqual(['p1', 'high', 'low'])
    expect(refs[1]).toEqual({ id: 'high', page: 2, x: 10, y: 700, name: 'Key figure' })
  })
})
