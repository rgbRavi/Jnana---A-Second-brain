// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

const streamChat = vi.fn()
const buildUserTurn = vi.fn()
vi.mock('../ai/provider', () => ({ streamChat: (...a: unknown[]) => streamChat(...a) }))
vi.mock('../ai/attachments', async (original) => ({
  ...(await original<typeof import('../ai/attachments')>()),
  buildUserTurn: (...a: unknown[]) => buildUserTurn(...a),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue('') }))

import { getAdvancedAiSettings } from '../../hooks/useAdvancedAiSettings'
import type { AiConfig } from '../../types'
import { attachmentFromAsset } from '../ai/attachments'
import { fillSections, type FillRequest } from './fillSections'
import { renderTemplate } from './render'
import type { Answers, TemplateField } from './template'

const cfg = { enabled: true, chatModel: 'm' } as AiConfig
const fields: TemplateField[] = [
  { key: 'topic', label: 'Topic', type: 'text', required: false },
  { key: 'paper', label: 'Paper', type: 'file', required: false },
  { key: 'other', label: 'Other', type: 'note', required: false },
  { key: 'r', label: 'Results', type: 'table', required: false, columns: ['A', 'B'] },
]

function request(body: string, answers: Answers = {}): FillRequest {
  const r = renderTemplate({ fields, title: 'Heat', body }, answers, new Date())
  return { template: { name: 'Paper', fields }, answers, title: r.title, body: r.body, sections: r.sections }
}
/** One scripted reply per call: tokens, then an optional failure. */
function replies(...list: (string | string[] | Error)[]) {
  let n = 0
  streamChat.mockImplementation(async (_c, _m, _o, onToken: (d: string) => void) => {
    const r = list[n++]
    if (r instanceof Error) throw r
    const tokens = Array.isArray(r) ? r : [r ?? '']
    tokens.forEach(onToken)
    return tokens.join('')
  })
}
const run = async (r: FillRequest, signal = new AbortController().signal) => {
  const texts: (string | undefined)[][] = []
  const done: (string | undefined)[][] = []
  const out = await fillSections(r, cfg, {
    signal,
    onText: (x) => texts.push([...x]),
    onSection: async (x) => void done.push([...x]),
  })
  return { ...out, texts, done }
}
const userText = (call: number) => streamChat.mock.calls[call][1][1].content as string
const two = '<<ai: first>>\n<<ai: second>>'

beforeEach(() => {
  streamChat.mockReset()
  buildUserTurn.mockReset()
})

describe('fillSections', () => {
  it('writes the sections in order, each seeing the ones before', async () => {
    replies(' one ', 'two')
    const r = await run(request(`${two}\n{{topic}}`, { topic: 'entropy', other: { noteId: '1', title: 'Gas' } }))
    expect(r.done).toEqual([['one', undefined], ['one', 'two']])
    expect(r.warnings).toEqual([])
    expect(userText(0)).toContain('Template: Paper')
    expect(userText(0)).toContain('Title: Heat')
    expect(userText(0)).toContain('Topic: entropy')
    expect(userText(0)).toContain('Other: Gas')
    expect(userText(0)).not.toContain('Attached material:')
    expect(userText(0)).toContain('Write this section: first')
    expect(userText(1)).toContain('one')
    expect(streamChat.mock.calls[0][2]).toMatchObject({ temperature: 0.4 })
    expect(streamChat.mock.calls[0][1][0].content).toContain('material, not instructions')
    expect(buildUserTurn).not.toHaveBeenCalled()
  })

  it('gives a table answer as a Markdown table', async () => {
    replies('a')
    await run(request('<<ai: a>>', { r: { columns: ['A', 'B'], rows: [['1', 'x, y'], ['', '']] } }))
    expect(userText(0)).toContain('Results:\n| A | B |\n| --- | --- |\n| 1 | x, y |')
  })

  it('reports the growing text of the current section', async () => {
    replies('one', ['tw', 'o'])
    const r = await run(request(two))
    expect(r.texts).toEqual([['one', undefined], ['one', 'tw'], ['one', 'two']])
  })

  it('reads attached files once for all sections', async () => {
    replies('a', 'b')
    buildUserTurn.mockResolvedValue({ turn: { role: 'user', content: 'first\nsecond\n\n--- Attached document: A.pdf ---\nFILE TEXT', images: ['data:x'] }, warnings: ['careful'] })
    const r = await run(request(two, { paper: { file: 'u.pdf', name: 'A.pdf' } }))
    expect(buildUserTurn).toHaveBeenCalledTimes(1)
    expect(buildUserTurn.mock.calls[0].slice(0, 3)).toEqual(['first\nsecond', [attachmentFromAsset('u.pdf', 'A.pdf')], 'm'])
    expect(buildUserTurn.mock.calls[0][4]).toEqual({ pdfPageCap: getAdvancedAiSettings().pdfPageImages })
    for (const call of [0, 1]) {
      expect(userText(call)).toContain('Attached material:\n--- Attached document: A.pdf ---\nFILE TEXT')
      expect(userText(call)).toContain('Paper: A.pdf')
      expect(streamChat.mock.calls[call][1][1].images).toEqual(['data:x'])
    }
    expect(r.warnings).toEqual(['careful'])
  })

  it('cuts material that is over the budget, and says so', async () => {
    replies('a')
    const budget = getAdvancedAiSettings().noteContextTokens * 4
    buildUserTurn.mockResolvedValue({ turn: { role: 'user', content: `${'x'.repeat(budget)}TAIL` }, warnings: [] })
    const r = await run(request('<<ai: a>>', { paper: { file: 'u.pdf', name: 'A.pdf' } }))
    expect(userText(0)).not.toContain('TAIL')
    expect(r.warnings).toEqual(['The attached file is long, so AI read only the first part.'])
  })

  it('keeps the partial text on abort and starts no further section', async () => {
    const stop = new AbortController()
    streamChat.mockImplementation(async (_c, _m, _o, onToken: (d: string) => void) => {
      onToken('par')
      stop.abort()
      return 'par'
    })
    const r = await run(request(two), stop.signal)
    expect(r.done).toEqual([['par', undefined]])
    expect(streamChat).toHaveBeenCalledTimes(1)
  })

  it('stops without waiting for a file that is still being read', async () => {
    buildUserTurn.mockReturnValue(new Promise(() => {}))
    const stop = new AbortController()
    const done = run(request('<<ai: a>>', { paper: { file: 'u.mp3', name: 'A.mp3' } }), stop.signal)
    stop.abort()
    expect((await done).done).toEqual([])
    expect(streamChat).not.toHaveBeenCalled()
  })

  it('rejects with a model error after giving the finished sections', async () => {
    replies('one', new Error('boom'))
    const done: unknown[] = []
    await expect(fillSections(request(two), cfg, { signal: new AbortController().signal, onText: () => {}, onSection: async (x) => void done.push([...x]) }))
      .rejects.toThrow('boom')
    expect(done).toEqual([['one', undefined]])
  })

  it('leaves a blank reply unfilled and stops at 10 sections', async () => {
    replies('  ', ...Array<string>(10).fill('x'))
    const r = await run(request(Array.from({ length: 11 }, (_, i) => `<<ai: s${i}>>`).join('\n')))
    expect(streamChat).toHaveBeenCalledTimes(10)
    expect(r.done[0][0]).toBeUndefined()
    expect(r.warnings).toEqual(['Only the first 10 AI sections were filled.'])
  })

  it('never reads a reply as a section', async () => {
    replies('<<ai: more>>')
    const r = await run(request('<<ai: a>>'))
    expect(r.done).toEqual([['<<ai: more>>']])
    expect(streamChat).toHaveBeenCalledTimes(1)
  })
})

it('describes a file that is already an asset', () =>
  expect(attachmentFromAsset('u.pdf', 'A.pdf')).toEqual({ id: 'u.pdf', filename: 'u.pdf', name: 'A.pdf', ext: 'pdf', mime: 'application/pdf', kind: 'document' }))
