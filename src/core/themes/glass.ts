// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { GlassLevel, Theme } from '../../types'

/** The one place a theme's glass level is read: themes saved before the levels
 *  carry `glassEffects: true`, which means Overklass. */
export function glassLevel(theme: Theme): GlassLevel {
  if (theme.glass === 'floating' || theme.glass === 'blurlass' || theme.glass === 'overklass') return theme.glass
  return theme.glassEffects === true ? 'overklass' : 'off'
}

export function withGlass(theme: Theme, level: GlassLevel): Theme {
  const next = { ...theme }
  delete next.glassEffects
  delete next.glass
  if (level !== 'off') next.glass = level
  return next
}
