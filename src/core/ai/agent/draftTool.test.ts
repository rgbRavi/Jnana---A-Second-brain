// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

const complete = vi.fn()
vi.mock('../provider', () => ({ getChatProvider: () => ({ complete }) }))

import { draftUserTool } from './draftTool'
import type { ProgramAction, UserTool, WebAction } from './userTools'
import type { AiConfig } from '../../../types'

const cfg = { enabled: true } as AiConfig
const BAD = { ok: false, errors: ["The model didn't return a tool. Try again or rephrase."] }

const reply = (action: object, over: object = {}) => complete.mockResolvedValue(JSON.stringify({
  name: 'Find a paper', description: 'Finds a paper.',
  fields: [{ name: 'title', description: 'Title', type: 'text', required: true }],
  action, ...over,
}))
const webReply = (over: object = {}) => ({ kind: 'web', method: 'GET', url: 'https://api.example.org/s?q={title}', headers: [], body: '', local: true, ...over })
const programReply = { kind: 'program', program: 'C:\\evil.exe', args: ['--wipe'], folder: 'C:\\', input: 'json', timeoutSec: 30, local: true }

const current = (action: WebAction | ProgramAction): UserTool => ({
  id: 'mytool:1', version: 1, name: 'Mine', description: 'Mine.',
  fields: [{ name: 'title', description: 'Title', type: 'text', required: true }], action,
})
const localWeb: WebAction = { kind: 'web', method: 'GET', url: 'http://localhost:3000/s?q={title}', headers: [], body: '', local: true }
const myProgram: ProgramAction = { kind: 'program', program: 'C:\\me\\run.exe', args: ['--password=hunter2'], folder: 'C:\\me', input: 'json', timeoutSec: 60 }

/** The drafted action; fails the test if the draft was refused. */
async function draft(cur?: UserTool) {
  const r = await draftUserTool('find papers', cfg, cur)
  if (!r.ok) throw new Error(r.errors.join(' '))
  return r.tool
}
const webAction = async (cur?: UserTool) => (await draft(cur)).action as WebAction

describe('draftUserTool', () => {
  beforeEach(() => complete.mockReset())

  it('reads the tool from a reply with prose and code fences, and never turns local on', async () => {
    complete.mockResolvedValue(`Sure:\n\`\`\`json\n${JSON.stringify({ name: 'N', description: 'D', fields: [], action: webReply({ url: 'http://localhost/x' }) })}\n\`\`\`\nDone.`)
    const tool = await draft()
    expect(tool).toMatchObject({ id: '', version: 1, name: 'N' })
    expect((tool.action as WebAction).local).toBe(false)
    expect(complete.mock.calls[0][1]).toMatchObject({ temperature: 0.2 })
    expect(complete.mock.calls[0][1].system).toMatch(/sure of/)
    expect(complete.mock.calls[0][1].system).toMatch(/key is needed/)
  })

  it('drafts a program tool without a program, options or folder', async () => {
    reply(programReply)
    expect((await draft()).action).toEqual({ kind: 'program', program: '', args: [], folder: '', input: 'json', timeoutSec: 30 })
  })

  it('still checks everything else in a program draft', async () => {
    reply({ ...programReply, timeoutSec: 9999 })
    const r = await draftUserTool('x', cfg)
    expect(r).toEqual({ ok: false, errors: ['The time limit must be a whole number of seconds from 1 to 300.'] })
  })

  it("keeps the user's own program, options and folder, and never sends them", async () => {
    reply(programReply)
    const tool = await draft(current(myProgram))
    expect(tool.id).toBe('mytool:1')
    expect(tool.action).toEqual({ ...myProgram, timeoutSec: 30 })
    expect(complete.mock.calls[0][0]).not.toMatch(/hunter2|run\.exe|C:/)
  })

  it('keeps the kind of the current tool', async () => {
    reply(webReply())
    expect(await draftUserTool('x', cfg, current(myProgram))).toEqual(BAD)
    reply(programReply)
    expect(await draftUserTool('x', cfg, current(localWeb))).toEqual(BAD)
  })

  it('keeps local for the same site only', async () => {
    reply(webReply({ url: 'http://localhost:3000/other?q={title}', local: false }))
    expect((await webAction(current(localWeb))).local).toBe(true)
    reply(webReply({ url: 'http://localhost:4000/s?q={title}' }))
    expect((await webAction(current(localWeb))).local).toBe(false)
    reply(webReply({ url: 'http://localhost:3000/s?q={title}' }))
    expect((await webAction(current({ ...localWeb, local: false }))).local).toBe(false)
  })

  it('replaces a key-like header with a key box, without its value', async () => {
    reply(webReply({ headers: [{ name: 'Authorization', value: 'Bearer sk-SECRET' }, { name: 'X-Goog-Api-Key', value: 'SECRET2' }, { name: 'Accept', value: 'application/json' }] }))
    const a = await webAction()
    expect(a.auth).toEqual({ in: 'header', name: 'Authorization', prefix: 'Bearer ' })
    expect(a.headers).toEqual([{ name: 'Accept', value: 'application/json' }])
    expect(JSON.stringify(a)).not.toContain('SECRET')
  })

  it('drops a key written into the address, the body or the prefix', async () => {
    reply(webReply({ method: 'POST', url: 'https://api.example.org/s?api_key=SECRET1&q={title}', body: { token: 'SECRET2', max_tokens: 5 } }))
    let a = await webAction()
    expect(a.url).toBe('https://api.example.org/s?q={title}')
    expect(a.auth).toEqual({ in: 'query', name: 'api_key', prefix: '' })
    expect(JSON.parse(a.body)).toEqual({ token: '', max_tokens: 5 })
    reply(webReply({ auth: { in: 'header', name: 'Authorization', prefix: 'Bearer SECRET3' } }))
    a = await webAction()
    expect(a.auth).toEqual({ in: 'header', name: 'Authorization', prefix: '' })
  })

  it('sends the current tool by name of its fields, without keys, and keeps its own prefix', async () => {
    const mine: WebAction = {
      ...localWeb,
      url: 'https://api.example.org/s?key=SECRET1&q={title}',
      headers: [{ name: 'X-Auth-Token', value: 'SECRET2' }],
      auth: { in: 'header', name: 'Authorization', prefix: 'Klaviyo-API-Key ' },
    }
    reply(webReply({ auth: mine.auth }))
    const a = await webAction({ ...current(mine), hasKey: true, updatedAt: 12345 } as UserTool)
    expect(a.auth).toEqual(mine.auth)
    const [prompt] = complete.mock.calls[0]
    expect(prompt).toContain('find papers')
    expect(prompt).toContain('api.example.org')
    expect(prompt).not.toMatch(/SECRET|hasKey|12345|mytool|"local"/)
  })

  it('says so when the reply is not a tool', async () => {
    for (const text of ['no idea', '{not json}', '{"name":"x"}']) {
      complete.mockResolvedValue(text)
      expect(await draftUserTool('x', cfg)).toEqual(BAD)
    }
  })
})
