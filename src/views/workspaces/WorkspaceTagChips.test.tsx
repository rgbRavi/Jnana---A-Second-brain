// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Note } from '../../types'
import { WorkspaceTagChips } from './WorkspaceTagChips'

const note = (id: string, tags: string[]): Note => ({ id, title: id, content: '', tags, createdAt: 0, updatedAt: 0 })

function Harness({ notes, initial = null }: { notes: Note[]; initial?: string | null }) {
  const [active, setActive] = useState<string | null>(initial)
  return (
    <>
      <WorkspaceTagChips notes={notes} active={active} onSelect={setActive} />
      <output data-testid="active">{active ?? 'none'}</output>
    </>
  )
}

describe('WorkspaceTagChips', () => {
  it('hides when there are no user tags', () => {
    const { container } = render(<Harness notes={[note('1', ['has:image']), note('2', [])]} />)
    expect(container.querySelector('button')).toBeNull()
  })

  it('selecting a chip filters, All clears', () => {
    render(<Harness notes={[note('1', ['math']), note('2', ['math', 'art'])]} />)
    fireEvent.click(screen.getByRole('button', { name: /#math/ }))
    expect(screen.getByTestId('active').textContent).toBe('math')
    expect(screen.getByRole('button', { name: /#math/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /^All/ }))
    expect(screen.getByTestId('active').textContent).toBe('none')
  })

  it('active tag that disappears resets to All', () => {
    const { rerender } = render(<Harness notes={[note('1', ['math']), note('2', ['art'])]} initial="math" />)
    expect(screen.getByTestId('active').textContent).toBe('math')
    const onSelect = vi.fn()
    rerender(<WorkspaceTagChips notes={[note('2', ['art'])]} active="math" onSelect={onSelect} />)
    expect(onSelect).toHaveBeenCalledWith(null)
  })

  it('a stored tag survives remount while notes load', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<WorkspaceTagChips notes={[]} loading active="math" onSelect={onSelect} />)
    expect(onSelect).not.toHaveBeenCalled()
    rerender(<WorkspaceTagChips notes={[note('1', ['math'])]} loading={false} active="math" onSelect={onSelect} />)
    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /#math/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('overflow shows +N more', () => {
    const tags = Array.from({ length: 15 }, (_, i) => `t${String(i).padStart(2, '0')}`)
    render(<Harness notes={[note('1', tags)]} />)
    expect(screen.queryByRole('button', { name: /#t14/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+3 more' }))
    expect(screen.getByRole('button', { name: /#t14/ })).toBeTruthy()
  })
})
