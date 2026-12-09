// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { toast } from '../lib/toast'
import { Toaster } from './Toaster'

describe('Toaster action link', () => {
  it('renders the link in place when the message names it, else at the end', () => {
    render(<Toaster />)
    const onClick = vi.fn()
    act(() => { toast('Bring it back from the Tags & tools button.', { action: { label: 'Tags & tools', onClick } }) })
    act(() => { toast('3 files downloaded', { action: { label: 'here', onClick } }) })

    const inline = screen.getByRole('button', { name: 'Tags & tools' })
    expect(inline.parentElement?.textContent).toBe('Bring it back from the Tags & tools button.')
    const appended = screen.getByRole('button', { name: 'here' })
    expect(appended.parentElement?.textContent).toBe('3 files downloaded here')
    inline.click()
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
