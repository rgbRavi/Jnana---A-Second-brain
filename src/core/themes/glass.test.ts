// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { glassLevel, withGlass } from './glass'
import { themeFromPreset } from './presets'
import { sanitizeUserTheme, themeFingerprint } from './sanitize'

const dark = themeFromPreset('dark')
const withoutTint = () => {
  const tokens: Record<string, string> = { ...dark.tokens }
  delete tokens['--glass-tint']
  return { ...dark, tokens: tokens as unknown as typeof dark.tokens }
}

describe('glass level', () => {
  it('reads levels, old themes and junk', () => {
    expect(glassLevel(dark)).toBe('off')
    expect(glassLevel({ ...dark, glass: 'floating' })).toBe('floating')
    expect(glassLevel({ ...dark, glass: 'blurlass' })).toBe('blurlass')
    expect(glassLevel({ ...dark, glassEffects: true })).toBe('overklass')
    expect(glassLevel({ ...dark, glassEffects: false })).toBe('off')
    expect(glassLevel({ ...dark, glass: 'x' as never })).toBe('off')
  })

  it('turning glass off also clears the old switch', () => {
    expect(glassLevel(withGlass({ ...dark, glassEffects: true }, 'off'))).toBe('off')
    expect(withGlass({ ...dark, glassEffects: true }, 'floating')).not.toHaveProperty('glassEffects')
  })

  it('has an adjustable tint that older themes get by default', () => {
    expect(dark.tokens['--glass-tint']).toBe('0.38')
    expect(sanitizeUserTheme(withoutTint())?.tokens['--glass-tint']).toBe('0.38')
    const tinted = (v: string) => sanitizeUserTheme({ ...dark, tokens: { ...dark.tokens, '--glass-tint': v } })
    expect(tinted('0.7')?.tokens['--glass-tint']).toBe('0.7')
    expect(tinted('0.1')?.tokens['--glass-tint']).toBe('0.38')
    expect(themeFingerprint(withoutTint())).toBe(themeFingerprint(dark))
  })
})
