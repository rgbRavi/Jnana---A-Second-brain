// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { TableAnswer } from '../../core/templates/template'
import { toast } from '../../lib/toast'
import { TableInput } from './TableInput'

const changes = vi.fn()
function Harness({ columns, start }: { columns: string[]; start?: TableAnswer }) {
  const [value, setValue] = useState(start)
  return <TableInput label="Results" columns={columns} value={value} onChange={(v) => { changes(v); setValue(v) }} />
}
const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add row' }))
const cell = (name: string) => screen.getByLabelText(name) as HTMLTextAreaElement
const paste = (el: HTMLElement, text: string) => fireEvent.paste(el, { clipboardData: { getData: () => text } })

describe('TableInput', () => {
  it('adds, types in and removes rows', () => {
    changes.mockReset()
    render(<Harness columns={['A', 'B']} />)
    add()
    expect(document.activeElement).toBe(cell('A, row 1'))
    fireEvent.change(cell('B, row 1'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 1' }))
    expect(changes.mock.calls.map((c) => c[0])).toEqual([
      { columns: ['A', 'B'], rows: [['', '']] },
      { columns: ['A', 'B'], rows: [['', '2']] },
      undefined,
    ])
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add row' }))
  })

  it('keeps the columns saved with the answer while it has rows', () => {
    const { unmount } = render(<Harness columns={['New']} start={{ columns: ['Old'], rows: [['1']] }} />)
    expect(cell('Old, row 1').value).toBe('1')
    add()
    expect(cell('Old, row 2')).toBeTruthy()
    unmount()
    render(<Harness columns={['New']} start={{ columns: ['Old'], rows: [] }} />)
    add()
    expect(cell('New, row 1')).toBeTruthy()
  })

  it('fills cells from a paste, and says when some did not fit', () => {
    const info = vi.spyOn(toast, 'info')
    render(<Harness columns={['A', 'B']} />)
    add()
    paste(cell('A, row 1'), 'a\tb')
    expect([cell('A, row 1').value, cell('B, row 1').value]).toEqual(['a', 'b'])
    expect(info).not.toHaveBeenCalled()
    paste(cell('B, row 1'), 'c\td')
    expect(info).toHaveBeenCalledWith("Some of the pasted cells didn't fit.")
    info.mockRestore()
  })
})
