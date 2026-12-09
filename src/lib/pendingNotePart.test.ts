// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { setPendingPart, takePendingPart, openNoteAt, subscribePendingPart } from './pendingNotePart'
import { eventBus } from './eventBus'

describe('pendingNotePart', () => {
  it('take returns the part once, then undefined', () => {
    setPendingPart('n1', { heading: 'Cells' })
    expect(takePendingPart('n1')).toEqual({ heading: 'Cells' })
    expect(takePendingPart('n1')).toBeUndefined()
  })

  it('notifies subscribers with the noteId until unsubscribed', () => {
    const fn = vi.fn()
    const off = subscribePendingPart(fn)
    setPendingPart('n3', { heading: 'A' })
    expect(fn).toHaveBeenCalledWith('n3')
    off()
    setPendingPart('n3', { heading: 'B' })
    expect(fn).toHaveBeenCalledTimes(1)
    takePendingPart('n3')
  })

  it('openNoteAt sets the part and navigates', () => {
    const fn = vi.fn()
    eventBus.on('note:navigate', fn)
    const note = { id: 'n2' } as any
    openNoteAt(note, { blockId: 'x' })
    eventBus.off('note:navigate', fn)
    expect(fn).toHaveBeenCalledWith(note)
    expect(takePendingPart('n2')).toEqual({ blockId: 'x' })
  })
})
