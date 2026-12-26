// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { fireEvent, render, screen } from '@testing-library/react'
import { getGeneralSettings, setGeneralSettings } from '../../hooks/useGeneralSettings'
import { GeneralSettingsPanel } from './GeneralSettingsPanel'

describe('Periodic notes settings', () => {
  it('stores the chosen template and leaves the other two alone', () => {
    render(<GeneralSettingsPanel />)
    fireEvent.click(screen.getByRole('combobox', { name: /^Weekly note/ }))
    fireEvent.pointerDown(screen.getByRole('option', { name: /Meeting/ }))
    expect(getGeneralSettings().periodTemplates).toEqual({ day: 'builtin:daily', week: 'builtin:meeting', month: 'builtin:monthly' })
  })

  it('says when the saved template is gone', () => {
    setGeneralSettings({ periodTemplates: { day: 'user:gone', week: 'builtin:weekly', month: 'builtin:monthly' } })
    render(<GeneralSettingsPanel />)
    expect(screen.getByRole('combobox', { name: /^Daily note/ }).textContent).toBe('Template no longer available')
  })
})
