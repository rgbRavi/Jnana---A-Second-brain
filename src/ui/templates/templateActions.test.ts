// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../core/ai/agent/agentStore', () => ({
  getAgents: () => [
    { name: 'Tutor', template: 'user:1', tools: ['create_note'] },
    { name: 'Coach', template: 'user:1', tools: ['create_note'] },
    { name: 'Reader', template: 'user:1', tools: ['read_note'] },
    { name: 'Other', template: 'user:2', tools: ['create_note'] },
  ],
}))

import type { NoteTemplate } from '../../core/templates/template'
import { getDialog, resolveDialog } from '../../lib/dialog'
import { removeTemplate } from './templateActions'

const template = (id: string) => ({ id, name: 'Lab' }) as NoteTemplate
const message = async (id: string) => {
  const done = removeTemplate(template(id))
  const text = getDialog()?.message
  resolveDialog(null)
  await done
  return text
}

describe('removeTemplate', () => {
  it('names the agents that would stop working', async () => {
    expect(await message('user:1')).toBe('Delete Lab? Notes made from it stay as they are. Agents that write with it will stop working until you pick another: Tutor, Coach.')
    expect(await message('user:3')).toBe('Delete Lab? Notes made from it stay as they are.')
  })
})
