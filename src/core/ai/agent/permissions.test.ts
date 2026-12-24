// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { findPermission, listPermissions } from './permissions'

describe('permissions', () => {
  it('lists the built-ins', () => {
    expect(listPermissions().map((p) => p.id)).toEqual(['jnana.runWithoutAsking', 'jnana.openApp', 'jnana.openPath', 'jnana.saveFile', 'jnana.startAgent'])
    expect(findPermission('jnana.openApp')?.describe('Spotify')).toBe('open Spotify')
    expect(findPermission('jnana.saveFile')).toMatchObject({ label: 'Save files', scoped: true, targetLabel: 'folder' })
    expect(findPermission('jnana.saveFile')?.describe('C:/Code/a.cpp')).toBe('save C:/Code/a.cpp')
    expect(findPermission('jnana.saveFile')?.matches?.('C:/Code/a.cpp', 'C:/Code')).toBe(true)
    expect(findPermission('jnana.runWithoutAsking')?.describe()).toBe('start without asking')
  })
  it('openPath matches same path or inside, separator-aware, case-insensitive on Windows', () => {
    const m = findPermission('jnana.openPath')!.matches!
    expect(m('C:/Notes/a.md', 'C:/Notes')).toBe(true)
    expect(m('C:/Notes2/a.md', 'C:/Notes')).toBe(false)
    expect(m('c:\\notes\\A.md', 'C:/Notes/')).toBe(true)
    expect(m('/home/a/B', '/home/a')).toBe(true)
    expect(m('/home/A/b', '/home/a')).toBe(false)
  })
})
