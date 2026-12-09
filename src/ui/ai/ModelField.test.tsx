// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { ModelField } from './AiSettingsPanel'
import { getModelHistory, rememberModel } from '../../core/ai'

beforeEach(() => localStorage.clear())

describe('ModelField', () => {
  it('remembers a name only once it is settled, not mid-typing', async () => {
    const onCommit = vi.fn()
    render(<ModelField id="m" value="" onCommit={onCommit} historyKey="chat" />)
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'dee' } })
    await act(() => new Promise((r) => setTimeout(r, 450))) // past the commit debounce
    expect(onCommit).toHaveBeenCalledWith('dee')
    expect(getModelHistory('chat')).toEqual([])
    fireEvent.change(input, { target: { value: 'deepseek-v4.1' } })
    fireEvent.blur(input)
    expect(getModelHistory('chat')).toEqual(['deepseek-v4.1'])
  })

  it('lists names used before, picks one with the keyboard, and removes one', () => {
    rememberModel('chat', 'llama3')
    rememberModel('chat', 'qwen3')
    const onCommit = vi.fn()
    render(<ModelField id="m" value="" onCommit={onCommit} historyKey="chat" />)
    const input = screen.getByRole('combobox')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['qwen3', 'llama3'])
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Delete', shiftKey: true })
    expect(getModelHistory('chat')).toEqual(['llama3'])
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledWith('llama3')
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
