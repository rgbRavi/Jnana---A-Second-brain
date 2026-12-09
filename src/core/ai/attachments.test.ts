// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Note } from '../../types'

const { assetText, getLinks, pdfPages, render, vision } = vi.hoisted(() => ({
  assetText: vi.fn(),
  getLinks: vi.fn(),
  pdfPages: vi.fn(),
  render: vi.fn(),
  vision: vi.fn(),
}))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('../media', () => ({ assetText }))
vi.mock('../notes', () => ({ getLinks, importFile: vi.fn(), uploadAsset: vi.fn() }))
vi.mock('../media/visionImages', () => ({ loadImageForVision: vi.fn(), renderPdfPagesForVision: render }))
vi.mock('../media/pdfText', () => ({ extractPdfPages: pdfPages }))
vi.mock('./capabilities', () => ({ isVisionModel: vision }))
vi.mock('./rag', () => ({ transcribeAudio: vi.fn() }))

import { buildUserTurn, type ChatAttachment } from './attachments'

const note = (id: string, content: string) => ({ id, title: id, content }) as Note

beforeEach(() => {
  assetText.mockReset()
  getLinks.mockReset().mockResolvedValue([])
  vision.mockReset().mockReturnValue(false)
  pdfPages.mockReset().mockResolvedValue(['intro', 'method', 'Figure 2: results chart'])
  render.mockReset().mockImplementation((_f: string, pages: number[]) => Promise.resolve(pages.map((p) => `img${p}`)))
})

describe('buildUserTurn', () => {
  it('sends an attached PDF as its text', async () => {
    assetText.mockResolvedValue('paper body')
    const a: ChatAttachment = { id: 'f.pdf', kind: 'document', name: 'paper.pdf', filename: 'f.pdf' }
    const { turn, warnings } = await buildUserTurn('summarize', [a], 'm')
    expect(assetText).toHaveBeenCalledWith('f.pdf')
    expect(turn.content).toContain('paper body')
    expect(warnings).toEqual([])
  })

  it('folds the text of PDFs embedded in an attached note', async () => {
    assetText.mockResolvedValue('pdf body')
    const n = note('n1', 'intro\n\n![pdf](jnana-asset://x.pdf)')
    const a: ChatAttachment = { id: 'note:n1', kind: 'note', name: 'n1', noteId: 'n1' }
    const { turn } = await buildUserTurn('', [a], 'm', [n])
    expect(assetText).toHaveBeenCalledWith('x.pdf')
    expect(turn.content).toContain('intro')
    expect(turn.content).toContain('pdf body')
  })

  it('still sends the note when its PDF cannot be read', async () => {
    assetText.mockRejectedValue(new Error('bad pdf'))
    const n = note('n1', 'intro ![pdf](jnana-asset://x.pdf)')
    const a: ChatAttachment = { id: 'note:n1', kind: 'note', name: 'n1', noteId: 'n1' }
    const { turn, warnings } = await buildUserTurn('', [a], 'm', [n])
    expect(turn.content).toContain('intro')
    expect(warnings[0]).toContain('bad pdf')
  })
})

describe('PDF pages as images', () => {
  const pdf: ChatAttachment = { id: 'f.pdf', kind: 'document', name: 'paper.pdf', filename: 'f.pdf', ext: 'pdf' }

  it('sends the pages the question needs to a vision model, labelled', async () => {
    vision.mockReturnValue(true)
    assetText.mockResolvedValue('text')
    const { turn } = await buildUserTurn('explain figure 2', [pdf], 'm')
    expect(render).toHaveBeenCalledWith('f.pdf', [3])
    expect(turn.images).toEqual(['img3'])
    expect(turn.content).toContain('Image 1: paper.pdf, page 3')
  })

  it('caps the pages and sends none to a model without vision', async () => {
    vision.mockReturnValue(true)
    assetText.mockResolvedValue('text')
    expect((await buildUserTurn('summarize', [pdf], 'm', [], { pdfPageCap: 2 })).turn.images).toEqual(['img1', 'img2'])
    expect((await buildUserTurn('summarize', [pdf], 'm', [], { pdfPageCap: 0 })).turn.images).toBeUndefined()
    vision.mockReturnValue(false)
    expect((await buildUserTurn('summarize', [pdf], 'm')).turn.images).toBeUndefined()
  })

  it('re-sends an earlier PDF only for pages the follow-up names', async () => {
    vision.mockReturnValue(true)
    expect((await buildUserTurn('what next?', [], 'm', [], { earlier: [pdf] })).turn.images).toBeUndefined()
    const { turn } = await buildUserTurn('look at page 2', [], 'm', [], { earlier: [pdf] })
    expect(turn.images).toEqual(['img2'])
    expect(assetText).not.toHaveBeenCalled() // its text went with the earlier message
  })
})
