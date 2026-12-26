// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

const complete = vi.fn()
vi.mock('../ai/provider', () => ({ getChatProvider: () => ({ complete }), getEmbeddingProvider: () => ({}) }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue('') }))

import type { AiConfig, Note } from '../../types'
import { draftTemplate } from './draftTemplate'
import type { NoteTemplate } from './template'

const cfg = { enabled: true } as AiConfig
const reply = { name: 'Lab', icon: 'x', description: '', fields: [], title: 'Lab', body: '## Aim', workspaceKinds: ['course'] }
const note = (id: string, content: string) => ({ id, title: id, content, tags: [], createdAt: 0, updatedAt: 0 }) as Note

describe('draftTemplate', () => {
  beforeEach(() => complete.mockReset())

  it('reads JSON inside a code fence and drops the kinds', async () => {
    complete.mockResolvedValue('```json\n' + JSON.stringify(reply) + '\n```')
    const r = await draftTemplate({ description: 'a lab' }, cfg)
    expect(r).toMatchObject({ ok: true, template: { name: 'Lab', id: '', source: 'user' } })
    expect(r.ok && r.template.workspaceKinds).toBeFalsy()
    expect(complete.mock.calls[0][1]).toMatchObject({ temperature: 0.2 })
  })

  it('reports prose and an invalid template', async () => {
    complete.mockResolvedValue('Sure, here is an idea.')
    expect(await draftTemplate({ description: 'x' }, cfg)).toEqual({ ok: false, errors: ["The model didn't return a template. Try again or rephrase."] })
    complete.mockResolvedValue(JSON.stringify({ ...reply, name: '' }))
    expect(await draftTemplate({ description: 'x' }, cfg)).toEqual({ ok: false, errors: ['The name must be 1 to 60 characters.'] })
  })

  it('keeps the id and source of the template it revises', async () => {
    complete.mockResolvedValue(JSON.stringify(reply))
    const current = { ...reply, id: 'builtin:lecture', version: 1, source: 'builtin' } as NoteTemplate
    expect(await draftTemplate({ description: 'x', current }, cfg)).toMatchObject({
      ok: true, template: { id: 'builtin:lecture', source: 'builtin', workspaceKinds: ['course'] },
    })
  })

  it('sends the notes, five at most', async () => {
    complete.mockResolvedValue(JSON.stringify(reply))
    await draftTemplate({ description: '', notes: [note('a', 'alpha text'), note('b', 'beta text')] }, cfg)
    expect(complete.mock.calls[0][0]).toContain('alpha text')
    expect(complete.mock.calls[0][0]).toContain('beta text')
    complete.mockClear()
    const six = Array.from({ length: 6 }, (_, i) => note(`n${i}`, 'x'))
    expect(await draftTemplate({ description: '', notes: six }, cfg)).toEqual({ ok: false, errors: ['Pick up to 5 notes.'] })
    expect(complete).not.toHaveBeenCalled()
  })
})

it('tells the model about AI sections and keeps the ones it drafts', async () => {
  complete.mockReset().mockResolvedValue(JSON.stringify({ ...reply, body: '## Summary\n\n<<ai: Sum up the paper>>' }))
  const r = await draftTemplate({ description: 'a paper' }, cfg)
  expect(complete.mock.calls[0][1].system).toContain("<<ai: instruction>> in the body is a section the app's AI writes")
  expect(r).toMatchObject({ ok: true, template: { body: '## Summary\n\n<<ai: Sum up the paper>>' } })
})

it('teaches the model tables and long text, and keeps a drafted table', async () => {
  const fields = [{ key: 'r', label: 'Results', type: 'table', required: false, columns: ['A', 'B'] }]
  complete.mockReset().mockResolvedValue(JSON.stringify({ ...reply, fields, body: '{{r}}' }))
  const res = await draftTemplate({ description: 'a lab' }, cfg)
  expect(complete.mock.calls[0][1].system).toContain('table only: 1-12')
  expect(complete.mock.calls[0][1].system).toContain('Use longtext for an answer of several sentences')
  expect(res).toMatchObject({ ok: true, template: { fields } })
})
