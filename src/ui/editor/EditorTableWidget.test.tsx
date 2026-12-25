// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { LiveEditor } from './LiveEditor'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve([])) }))

const open = (csv: string) => render(<LiveEditor value={`\`\`\`table\n${csv}\n\`\`\``} onChange={() => {}} notes={[]} />)
const cell = (r: number, c: number) => document.querySelector<HTMLTextAreaElement>(`textarea[data-r="${r}"][data-c="${c}"]`)!
/** True when the browser may move focus itself. */
const tab = (r: number, c: number, shiftKey = false) => {
  cell(r, c).focus()
  return fireEvent.keyDown(cell(r, c), { key: 'Tab', shiftKey })
}

describe('Tab in the table grid', () => {
  it('goes on to the next row, and back', () => {
    open('A,B\n1,2')
    tab(0, 1)
    expect(document.activeElement).toBe(cell(1, 0))
    tab(1, 0, true)
    expect(document.activeElement).toBe(cell(0, 1))
  })

  it('leaves the grid backwards from the first cell', () => {
    open('A,B\n1,2')
    expect(tab(0, 0, true)).toBe(true)
  })

  it('adds a row after a filled last row, and leaves after a blank one', () => {
    open('A,B\n1,2')
    expect(tab(1, 1)).toBe(false)
    expect(cell(2, 1)).toBeTruthy()
    expect(tab(2, 1)).toBe(true)
    expect(cell(3, 0)).toBeNull()
  })
})

describe('header colours', () => {
  const outside = vi.fn((e: KeyboardEvent) => e.key)
  afterEach(() => document.removeEventListener('keydown', outside))

  it('closes on Esc and keeps the key from the dialog behind it', () => {
    open('A,B\n1,2')
    document.addEventListener('keydown', outside)
    fireEvent.click(screen.getByRole('button', { name: /Header/ }))
    expect(screen.getByLabelText('No colour')).toBeTruthy()
    fireEvent.keyDown(cell(0, 0), { key: 'Escape' })
    expect(screen.queryByLabelText('No colour')).toBeNull()
    expect(outside).not.toHaveBeenCalled()
  })
})
