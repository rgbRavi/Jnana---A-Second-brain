// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Note, AiConfig } from '../../../types'
import type { ToolContext } from './tools'
import { FatalToolError } from './tools'
import { makeStagedNoteTool, backgroundTools } from './backgroundTools'
import { KNOWLEDGE_BASE_CREATOR, agentById, estimateRunTokens } from './agents'
import { registerTool, type ToolEnv } from './toolRegistry'
import { createStagedNote } from '../../agentRuns'
import { registerPlaceholder, unregisterPlaceholders } from '../../templates/placeholders'
import type { NoteTemplate } from '../../templates/template'

vi.mock('../../agentRuns', () => ({ createStagedNote: vi.fn() }))

const ctx = {} as ToolContext
const onCreated = vi.fn()
const target = (written = 0, maxNotes = 5) => ({ folder: async () => 'f', maxNotes, written: () => written, onCreated })

beforeEach(() => vi.clearAllMocks())

describe('makeStagedNoteTool', () => {
  it('refuses past the note cap without calling Rust', async () => {
    const tool = makeStagedNoteTool(target(1, 1))
    expect(await tool.run({ title: 'X', content: 'y' }, ctx)).toMatch(/Note limit reached \(1\)/)
    expect(createStagedNote).not.toHaveBeenCalled()
  })

  it('creates, reports, and notifies', async () => {
    const note = { id: 'n' } as Note
    vi.mocked(createStagedNote).mockResolvedValue(note)
    let n = 0
    const tool = makeStagedNoteTool({ folder: async () => 'f', maxNotes: 3, written: () => n, onCreated: () => void n++ })
    expect(await tool.run({ title: ' A ', content: 'c', tags: 'x, y' }, ctx)).toBe('Created "A" for review (1 of 3).')
    expect(createStagedNote).toHaveBeenCalledWith('f', 'A', 'c', ['x', 'y'])
  })

  it('returns a duplicate-title refusal to the model', async () => {
    vi.mocked(createStagedNote).mockRejectedValue('A note titled "X" already exists.')
    const out = await makeStagedNoteTool(target()).run({ title: 'X', content: 'y' }, ctx)
    expect(out).toMatch(/^Not created: /)
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('throws when the review folder is gone', async () => {
    vi.mocked(createStagedNote).mockRejectedValue('The review folder no longer exists, so the note was not created.')
    await expect(makeStagedNoteTool(target()).run({ title: 'X', content: 'y' }, ctx)).rejects.toBeInstanceOf(FatalToolError)
  })
})

describe('makeStagedNoteTool folder', () => {
  it('reports a folder that could not be created; a vanished one is fatal', async () => {
    const run = (why: string) => makeStagedNoteTool({ ...target(), folder: () => Promise.reject(why) }).run({ title: 'X' }, ctx)
    expect(await run('disk full')).toBe('Not created: disk full')
    await expect(run('The review folder no longer exists')).rejects.toBeInstanceOf(FatalToolError)
    expect(createStagedNote).not.toHaveBeenCalled()
  })
})

describe('backgroundTools', () => {
  it('never includes chat write tools; web tools only with a provider', () => {
    const r = backgroundTools(KNOWLEDGE_BASE_CREATOR, { enabled: true } as AiConfig, target(), 1000)
    const names = r.tools.map((t) => t.def.name)
    expect(names).toEqual(['search_notes', 'read_note', 'create_note'])
    expect(names).not.toContain('append_to_note')
    expect(r.systemExtra).toBe("Web search isn't set up, so work from the user's notes only and say so in your final answer.")
  })

  it('says nothing about web search to an agent that was not given it', () => {
    const def = { ...KNOWLEDGE_BASE_CREATOR, tools: ['search_notes'] }
    expect(backgroundTools(def, { enabled: true } as AiConfig, target(), 1000).systemExtra).toBe('')
  })
})

describe('backgroundTools web budget', () => {
  it('gives the KB agent 15 searches', async () => {
    const r = backgroundTools(KNOWLEDGE_BASE_CREATOR, { enabled: true, webSearchProvider: 'searxng', webSearchBaseUrl: 'http://x' } as AiConfig, target(), 1000)
    const search = r.tools.find((t) => t.def.name === 'web_search')!
    const out: string[] = []
    for (let i = 0; i < 16; i++) out.push(await search.run({ query: '' }, ctx))
    expect(out[14]).toBe('Give a search query.')
    expect(out[15]).toMatch(/Search budget reached/)
  })

  it('tells the model its web budget so it can plan', () => {
    const r = backgroundTools(KNOWLEDGE_BASE_CREATOR, { enabled: true, webSearchProvider: 'searxng', webSearchBaseUrl: 'http://x' } as AiConfig, target(), 1000)
    expect(r.systemExtra).toContain('15 web searches and 25 page reads')
  })
})

describe('backgroundTools web pairing', () => {
  it('keeps read_page for agents that only list web_search', () => {
    const def = { ...KNOWLEDGE_BASE_CREATOR, tools: ['web_search'] }
    const cfg = { enabled: true, webSearchProvider: 'searxng', webSearchBaseUrl: 'http://x' } as AiConfig
    expect(backgroundTools(def, cfg, target(), 1000).tools.map((t) => t.def.name)).toEqual(['web_search', 'read_page'])
  })
})

describe('backgroundTools extras', () => {
  it("hands the agent's plugin settings to its tools", () => {
    let seen: ToolEnv | undefined
    const off = registerTool({ id: 'com.acme.t', label: 'T', summary: 's', source: 'Acme', make: (env) => ((seen = env), null) })
    const extras = { 'com.acme': { city: 'Goa' } }
    backgroundTools({ ...KNOWLEDGE_BASE_CREATOR, tools: ['com.acme.t'], extras }, { enabled: true } as AiConfig, target(), 1000)
    off()
    expect(seen?.extras).toEqual(extras)
  })
})

describe('backgroundTools for the Knowledge rectifier', () => {
  const rectifier = () => agentById('builtin:knowledge-rectifier')!
  const names = (cfg: object) => backgroundTools(rectifier(), cfg as AiConfig, target(), 1000).tools.map((t) => t.def.name)

  it('gets every tool it lists, and still starts without web search', () => {
    expect(names({ enabled: true, webSearchProvider: 'searxng', webSearchBaseUrl: 'http://x' })).toEqual(rectifier().tools)
    expect(names({ enabled: true })).toEqual(['search_notes', 'read_note', 'recent_notes', 'graph_neighbors', 'propose_edit'])
  })
})

describe('agents helpers', () => {
  it('looks up built-ins and estimates tokens', () => {
    expect(agentById('builtin:knowledge-base')).toBe(KNOWLEDGE_BASE_CREATOR)
    expect(agentById('nope')).toBeUndefined()
    expect(estimateRunTokens(KNOWLEDGE_BASE_CREATOR)).toBe(40 * 6000)
    expect(estimateRunTokens({ ...KNOWLEDGE_BASE_CREATOR, context: ['a', 'b'] })).toBe(40 * (6000 + 2 * 4000))
  })
})

describe('makeStagedNoteTool with a template', () => {
  const template: NoteTemplate = {
    id: 'user:1', version: 1, source: 'user', name: 'Concept', icon: 'x', description: '',
    fields: [{ key: 'concept', label: 'Concept', type: 'text', required: true }, { key: 'after', label: 'After', type: 'note', required: false }],
    title: '{{concept}}', body: `{{after}}\n{{cursor}}\n${'x'.repeat(3000)}`,
  }
  const make = (get: () => NoteTemplate | undefined = () => template) =>
    makeStagedNoteTool({ ...target(), template: { get, at: template } })
  const empty = { notes: [] } as unknown as ToolContext

  it('takes its parameters from the template and keeps the answers', async () => {
    vi.mocked(createStagedNote).mockResolvedValue({ id: 'n9', title: 'Heat' } as Note)
    const tool = make()
    expect(Object.keys((tool.def.parameters as { properties: object }).properties)).toEqual(['concept', 'after', 'main_text', 'title', 'tags'])
    expect(tool.def.description).toContain('Notes follow the template "Concept". Its outline:\n{{after}}')
    expect(tool.def.description.length).toBeLessThan(2200)
    expect(await tool.run({ concept: 'Heat', tags: ['a'] }, empty)).toMatch(/^Created "Heat" for review/)
    const call = vi.mocked(createStagedNote).mock.calls[0]
    expect(call.slice(0, 2)).toEqual(['f', 'Heat'])
    expect(call.slice(3)).toEqual([['a'], undefined, { templateId: 'user:1', answers: { concept: 'Heat' } }])
    // a note made earlier in this run can be the answer to a note field
    expect(await tool.run({ concept: 'Work', after: 'heat' }, empty)).toMatch(/^Created/)
    expect(vi.mocked(createStagedNote).mock.calls[1][5]).toMatchObject({ answers: { after: { noteId: 'n9', title: 'Heat' } } })
  })

  it('reports a problem without counting a note', async () => {
    expect(await make().run({}, empty)).toBe('Not created: concept is required.')
    expect(createStagedNote).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('ends the run when the template was changed, even while the folder is made', async () => {
    await expect(make(() => ({ ...template })).run({ concept: 'Heat' }, empty)).rejects.toBeInstanceOf(FatalToolError)
    let now = template
    const tool = makeStagedNoteTool({ ...target(), folder: async () => { now = { ...template }; return 'f' }, template: { get: () => now, at: template } })
    await expect(tool.run({ concept: 'Heat' }, empty)).rejects.toThrow('The template was changed while this agent was running. Run it again.')
    expect(createStagedNote).not.toHaveBeenCalled()
  })

  it("fills a plugin's placeholder", async () => {
    registerPlaceholder('p', { name: 'w', label: 'W', run: () => 'sunny' })
    const t: NoteTemplate = { ...template, title: '{{concept}}', body: '{{w}}' }
    vi.mocked(createStagedNote).mockResolvedValue({ id: 'n' } as Note)
    await makeStagedNoteTool({ ...target(), template: { get: () => t, at: t } }).run({ concept: 'Heat', main_text: '' }, { notes: [] } as unknown as ToolContext)
    expect(vi.mocked(createStagedNote).mock.calls[0][2]).toBe('sunny')
    unregisterPlaceholders('p')
  })

  it('is as before without a template', () =>
    expect(makeStagedNoteTool(target()).def).toEqual({
      name: 'create_note',
      description: 'Write a new note into the review folder for the user to review.',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' }, content: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
        required: ['title', 'content'],
      },
    }))
})
