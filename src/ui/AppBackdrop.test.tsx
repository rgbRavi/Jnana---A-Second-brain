// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AppBackdrop } from './AppBackdrop'
import type { Theme } from '../types'

const state = vi.hoisted(() => ({ theme: {} as Partial<Theme> }))
vi.mock('../hooks/useTheme', () => ({ useTheme: () => ({ theme: state.theme }) }))
vi.mock('../core/notes', () => ({ assetUrl: (f: string) => `asset://${f}` }))

function draw(theme: Partial<Theme>) {
  state.theme = theme
  return render(<AppBackdrop />).container
}

describe('AppBackdrop', () => {
  it('draws nothing when glass is off and there is no wallpaper', () => {
    expect(draw({}).childElementCount).toBe(0)
  })

  it('gives glass a gradient to bend when there is nothing else', () => {
    const c = draw({ glass: 'overklass' })
    expect(c.childElementCount).toBe(1)
    expect(screen.getByTestId('glass-backdrop')).toBeInTheDocument()
  })

  it('leaves a wallpaper alone', () => {
    const c = draw({ glass: 'overklass', wallpaper: { asset: 'w.png' } })
    expect(c.childElementCount).toBeGreaterThan(0)
    expect(screen.queryByTestId('glass-backdrop')).toBeNull()
  })
})
