// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { ContextMenu } from './ContextMenu'
import { DialogHost } from './DialogHost'
import { Toaster } from './Toaster'
import { showConfirmDialog, resolveDialog } from '../lib/dialog'
import { toast } from '../lib/toast'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

describe('glass surfaces', () => {
  it('registers a context menu', () => {
    render(<ContextMenu x={1} y={1} items={[{ label: 'One', onClick: () => {} }]} onClose={() => {}} />)
    expect(screen.getByRole('menu')).toHaveAttribute('data-fx', 'float')
  })

  it('registers a dialog that opens later, marks its backdrop and leaves focus alone', () => {
    render(<DialogHost />)
    act(() => void showConfirmDialog({ title: 'Sure?', message: 'm', confirmLabel: 'Yes' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('data-fx', 'float')
    expect(dialog.parentElement).toHaveAttribute('data-fx-overlay')
    expect(dialog.contains(document.activeElement)).toBe(true)
    act(() => resolveDialog(null))
  })

  it('registers a toast', () => {
    render(<Toaster />)
    act(() => void toast('Saved'))
    expect(screen.getByRole('status')).toHaveAttribute('data-fx', 'float')
  })
})
