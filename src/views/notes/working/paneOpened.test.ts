// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// `pane:opened` is the motion moment for "a Desk pane just received a
// note". `note:opened` isn't it — that fires for the gallery peek too, and the
// desk's own open paths never fired anything.

import { describe, it, expect, afterEach } from 'vitest'
import { eventBus } from '../../../lib/eventBus'
import { MOTION_MOMENTS } from '../../../lib/motion/moments'
import { openNoteInWorking, splitWorkingBeside, openNoteInWorkingAt, getWorkingLayout } from './useWorkingLayout'

const seen: unknown[] = []
const on = (p: unknown) => seen.push(p)

afterEach(() => {
  eventBus.off('pane:opened', on)
  seen.length = 0
})

describe('pane:opened', () => {
  it('fires for a tab, a split and an explorer drop, with the note id', () => {
    eventBus.on('pane:opened', on)
    openNoteInWorking('p1')
    splitWorkingBeside('p2', 'right')
    const group = getWorkingLayout().activeGroup!
    openNoteInWorkingAt('p3', group, 0)
    expect(seen).toEqual([{ noteId: 'p1' }, { noteId: 'p2' }, { noteId: 'p3' }])
  })

  it('is a labelled motion moment', () => {
    expect(MOTION_MOMENTS['pane:opened']).toBeTruthy()
  })
})
