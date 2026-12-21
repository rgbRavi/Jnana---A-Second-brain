// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { findOutput, listOutputs, outputForTool, registerOutput } from './outputRegistry'

describe('outputRegistry', () => {
  it('registers notes and files at load', () => {
    expect(listOutputs().map((o) => o.id)).toEqual(['jnana.note', 'jnana.file'])
    expect(outputForTool('save_file')?.id).toBe('jnana.file')
    expect(findOutput('jnana.note')?.tool).toBe('create_note')
  })
  it('throws on a duplicate id; unregister removes', () => {
    const part = { id: 'x.y', label: 'Y', summary: '', icon: 'Bot', tool: 'y_tool', storage: 'item' as const }
    const off = registerOutput(part)
    expect(() => registerOutput(part)).toThrow()
    off()
    expect(findOutput('x.y')).toBeUndefined()
  })
})
