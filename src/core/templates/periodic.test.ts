// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { DEFAULT_VAULT_ID, type Note } from '../../types'
import { findPeriodNote, periodKey } from './periodic'

const fri = new Date(2026, 11, 25, 23, 30)

describe('periodic', () => {
  it('names the period by its first local day', () => {
    expect(periodKey('day', fri, 'monday')).toBe('day:2026-12-25')
    expect(periodKey('week', fri, 'monday')).toBe('week:2026-12-21')
    expect(periodKey('week', fri, 'sunday')).toBe('week:2026-12-20')
    expect(periodKey('week', new Date(2027, 0, 1), 'monday')).toBe('week:2026-12-28')
    expect(periodKey('month', fri, 'monday')).toBe('month:2026-12-01')
  })
  it('finds the oldest live note of this vault', () => {
    const n = (id: string, createdAt: number, vaultId?: string) => ({ id, createdAt, vaultId }) as Note
    const r = (noteId: string) => ({ noteId, templateId: 't', answers: { _period: 'day:2026-12-25' } })
    const rows = ['trashed', 'other', 'new', 'old'].map(r)
    const live = [n('other', 1, 'v2'), n('new', 3), n('old', 2)]
    expect(findPeriodNote(rows, live, DEFAULT_VAULT_ID, 'day:2026-12-25')?.id).toBe('old')
    expect(findPeriodNote(rows, live, DEFAULT_VAULT_ID, 'day:2026-12-26')).toBeUndefined()
  })
})
