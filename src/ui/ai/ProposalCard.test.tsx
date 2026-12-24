// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ProposalCard } from './ProposalCard'

const action = { id: 'p1', kind: 'create' as const, summary: 'Create note “Synthesis”', title: 'Synthesis' }

describe('ProposalCard', () => {
  it('offers "Open note" only once the note is applied', () => {
    const onOpen = vi.fn()
    const { rerender } = render(<ProposalCard action={action} applied={false} skipped={false} onApply={vi.fn()} onSkip={vi.fn()} onOpen={onOpen} />)
    expect(screen.queryByRole('button', { name: 'Open note' })).toBeNull()
    rerender(<ProposalCard action={action} applied skipped={false} onApply={vi.fn()} onSkip={vi.fn()} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open note' }))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('renders an agent proposal with a Start button', () => {
    const onApply = vi.fn()
    const a = { id: 'p2', kind: 'agent' as const, agentId: 'a1', prompt: 'dig in', summary: 'Start Scout: dig in' }
    render(<ProposalCard action={a} applied={false} skipped={false} onApply={onApply} onSkip={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(onApply).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy()
  })
})
