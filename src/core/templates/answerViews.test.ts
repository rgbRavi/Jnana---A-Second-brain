// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SORT } from './answerRows'

const v = { name: ' ML ', templateId: 't', filters: [{ key: 'a', text: 'x' }, { key: 'b', text: 'y' }], sort: { key: 'a', order: 'asc' as const }, onHome: false }
let store: typeof import('./answerViews')
beforeEach(async () => {
  localStorage.clear()
  vi.resetModules()
  store = await import('./answerViews')
})

describe('answerViews', () => {
  it('keeps views across a restart and trims the name', async () => {
    const made = store.saveAnswerView(v)
    vi.resetModules()
    expect((await import('./answerViews')).getAnswerViews()).toEqual([{ ...v, id: made.id, name: 'ML' }])
  })
  it('drops bad stored views, refuses a blank name and a 51st view', () => {
    localStorage.setItem('jnana.answerViews.v1', JSON.stringify([{ id: 'x' }, null, 1]))
    expect(store.getAnswerViews()).toEqual([])
    expect(() => store.saveAnswerView({ ...v, name: '  ' })).toThrow()
    for (let i = 0; i < 50; i++) store.saveAnswerView(v)
    expect(() => store.saveAnswerView(v)).toThrow(/50/)
    expect(store.getAnswerViews()).toHaveLength(50)
  })
  it('swaps keys and forgets a removed one', () => {
    expect(store.moveKeys(v, [['a', 'b'], ['b', 'a']])).toMatchObject({ filters: [{ key: 'b', text: 'x' }, { key: 'a', text: 'y' }], sort: { key: 'b' } })
    expect(store.moveKeys(v, [['a', null]])).toMatchObject({ filters: [{ key: 'b', text: 'y' }], sort: DEFAULT_SORT })
  })
  it('follows a rename once it is saved, not when it fails', async () => {
    const { rewritingAnswers } = await import('./templateStore')
    const { id } = store.saveAnswerView(v)
    const key = () => store.getAnswerViews().find((x) => x.id === id)!.sort.key
    await rewritingAnswers('t', [['a', 'z']], async () => { throw new Error() }).catch(() => {})
    await Promise.resolve()
    expect(key()).toBe('a')
    await rewritingAnswers('t', [['a', 'z']], async () => {})
    await vi.waitFor(() => expect(key()).toBe('z'))
  })
})
