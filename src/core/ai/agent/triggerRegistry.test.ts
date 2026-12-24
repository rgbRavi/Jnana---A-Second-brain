// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, describe, expect, it, vi } from 'vitest'

const logError = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/logger', () => ({ log: { error: logError } }))

import { findTrigger, fireTrigger, listTriggers, onTrigger, registerTrigger } from './triggerRegistry'

const part = { id: 'jnana.test', label: 'You finish a quiz', summary: 's' }
const offs: (() => void)[] = []
afterEach(() => {
  offs.splice(0).forEach((off) => off())
  logError.mockClear()
})

describe('triggerRegistry', () => {
  it('registers, lists and removes a trigger, and refuses a second one with its id', () => {
    const off = registerTrigger(part)
    expect(findTrigger(part.id)).toBe(part)
    expect(listTriggers()).toEqual([part])
    expect(() => registerTrigger({ ...part })).toThrow('Trigger already registered: jnana.test')
    off()
    expect(findTrigger(part.id)).toBeUndefined()
  })

  it('passes the part and text to handlers until they are removed; an unknown id does nothing', () => {
    offs.push(registerTrigger(part))
    const handler = vi.fn()
    const off = onTrigger(handler)
    fireTrigger('gone', { text: 'x' })
    expect(handler).not.toHaveBeenCalled()
    fireTrigger(part.id, { text: 'score 3' })
    fireTrigger(part.id)
    expect(handler.mock.calls).toEqual([[part, 'score 3'], [part, '']])
    off()
    fireTrigger(part.id)
    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('a handler that throws reaches neither the caller nor the next handler, and no text is logged', () => {
    offs.push(registerTrigger(part), onTrigger(() => { throw new Error('secret answer') }))
    const next = vi.fn()
    offs.push(onTrigger(next))
    expect(() => fireTrigger(part.id, { text: 'secret answer' })).not.toThrow()
    expect(next).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logError.mock.calls)).not.toContain('secret')
  })
})
