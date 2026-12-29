// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { render } from '@testing-library/react'
import { NoteItem } from './NoteItem'
import type { Note } from '../../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }))

const note: Note = { id: 'n1', title: 'T', content: 'body', tags: [], createdAt: 0, updatedAt: 0 }

describe('NoteItem glass', () => {
  it('is a card, or a row when compact, and re-registers on a change of variant', () => {
    const view = (variant: 'card' | 'compact') => <NoteItem note={note} variant={variant} onUpdate={vi.fn()} onRemove={vi.fn()} />
    const { container, rerender } = render(view('card'))
    const card = () => container.querySelector('[data-anchor="note"]')
    expect(card()).toHaveAttribute('data-fx', 'card')
    rerender(view('compact'))
    expect(card()).toHaveAttribute('data-fx', 'row')
    rerender(view('card'))
    expect(card()).toHaveAttribute('data-fx', 'card')
  })
})
