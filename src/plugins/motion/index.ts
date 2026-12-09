// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { Plugin } from '../../types'
import { foldToBin, letterToNotes, transitionMs } from './effects'
import { showConstellation } from './constellation'
import { linkThread } from './linkThread'
import {
  backFromTrash,
  contextSwitch,
  folderCatch,
  folderSlide,
  newNoteBeacon,
  paneArrive,
  quizSparkle,
  snappedThread,
  starPop,
  tagTick,
} from './small'

/** Plays at most once per `ms`: bulk actions (tagging, restoring or moving many
 *  notes at once) fire one event per note. A local timestamp, so a skipped call
 *  costs no motion budget. */
function throttled<T>(ms: number, fn: (p: T) => void): (p: T) => void {
  let last = 0
  return (p) => {
    const now = Date.now()
    if (now - last < ms) return
    last = now
    fn(p)
  }
}

/**
 * First-party motion effects, built on the public `ctx.motion` API so they double
 * as its reference use. All off until switched on in Settings → Plugins → Jnana
 * Motion (plain `registerSettings` toggles); read per event, so no reload.
 */
export const motionPlugin: Plugin = {
  id: 'jnana.motion',
  name: 'Jnana Motion',
  version: '1.0.0',
  async init(ctx) {
    const motion = ctx.motion
    if (!motion) return

    // Bulk delete fires one `note:trashing` per note, back to back, and each
    // fold charges the motion budget ~10 times (anchors, clone, six animates)
    // — deleting a few dozen notes at once would otherwise trip the runaway
    // limit and get this plugin auto-disabled. A local-timestamp throttle (no
    // API call, so a skipped fold costs nothing) caps it at 4 folds/s ≈ 40
    // calls/s, under the 50/s budget, without needing a queue.
    let lastFoldAt = 0
    const fold = (p: { id?: string } | undefined) => {
      if (!p?.id) return
      const now = Date.now()
      if (now - lastFoldAt < 250) return
      lastFoldAt = now
      foldToBin(motion, p.id)
    }
    // Saving tucks the composer back into its pill; start the letter from the pill
    // once that collapse has played (the panel's own transition length, so it
    // tracks the theme's motion speed).
    const letter = () => {
      window.setTimeout(() => letterToNotes(motion), transitionMs(motion.anchor('composer')))
    }

    // Claim a moment only while its switch is on, so a switched-off effect never
    // shows up as a contender in Settings → Appearance → Motion. As a built-in,
    // any third-party plugin claiming the same moment wins unless the user picks.
    // `link:created` also fires in bulk — a rename rewriting links, the boot
    // re-sync, creating a note many others point at. A fork costs ~16 calls, so
    // at most one per 400 ms keeps a burst near 40/s, under the 50/s budget.
    let lastThreadAt = 0
    const thread = (p: { fromId?: string; toId?: string } | undefined) => {
      if (!p?.fromId || !p.toId) return
      const now = Date.now()
      if (now - lastThreadAt < 400) return
      lastThreadAt = now
      linkThread(motion, p.fromId, p.toId)
    }

    type Id = { id?: string } | undefined
    const switched = throttled(250, () => contextSwitch(motion))
    // The ten small effects (small.ts). Throttles sized to each effect's call cost.
    const small: { key: string; moment: string; handler: (p: never) => void }[] = [
      { key: 'folderCatch', moment: 'note:moved', handler: throttled(250, (p: { folderId?: string | null } | undefined) => folderCatch(motion, p?.folderId)) },
      { key: 'newNoteBeacon', moment: 'note:created', handler: throttled(250, (p: Id) => p?.id && newNoteBeacon(motion, p.id)) },
      { key: 'starPop', moment: 'note:favourited', handler: throttled(150, (p: { noteId?: string; on?: boolean } | undefined) => p?.noteId && starPop(motion, p.noteId, p.on === true)) },
      { key: 'tagTick', moment: 'note:tagged', handler: throttled(250, (p: Id) => p?.id && tagTick(motion, p.id)) },
      { key: 'paneArrive', moment: 'pane:opened', handler: throttled(250, (p: { noteId?: string } | undefined) => p?.noteId && paneArrive(motion, p.noteId)) },
      { key: 'backFromTrash', moment: 'note:restored', handler: throttled(400, () => backFromTrash(motion)) },
      { key: 'contextSwitch', moment: 'vault:switched', handler: switched },
      { key: 'contextSwitch', moment: 'workspace:scoped', handler: switched },
      { key: 'folderSlide', moment: 'folder:moved', handler: throttled(250, (p: Id) => p?.id && folderSlide(motion, p.id)) },
      { key: 'quizSparkle', moment: 'quiz:completed', handler: throttled(1000, (p: { total?: number; max?: number } | undefined) => quizSparkle(motion, p?.total ?? 0, p?.max ?? 0)) },
      { key: 'snappedThread', moment: 'link:removed', handler: throttled(400, (p: { fromId?: string } | undefined) => p?.fromId && snappedThread(motion, p.fromId)) },
    ]

    // Each handler takes its own moment's payload; `never` lets one list hold them.
    const effects: { key: string; moment: string; handler: (p: never) => void }[] = [
      { key: 'foldToBin', moment: 'note:trashing', handler: fold },
      { key: 'letterToNotes', moment: 'composer:saving', handler: letter },
      { key: 'linkThread', moment: 'link:created', handler: thread },
      ...small,
    ]
    const unclaim = new Map<string, () => void>()
    // Idle constellation: an `idle` trigger, not a moment. Any settings change
    // re-arms it from scratch (and closes a show in progress).
    let stopIdle: (() => void) | null = null
    let closeShow: (() => void) | null = null
    const close = () => {
      closeShow?.()
      closeShow = null
    }
    const apply = (values: Record<string, unknown>) => {
      for (const { key, moment, handler } of effects) {
        // One switch can claim several moments (context switch), so key by both.
        const id = `${key}:${moment}`
        const want = values[key] === true
        if (want && !unclaim.has(id)) unclaim.set(id, motion.on(moment, handler))
        if (!want) {
          unclaim.get(id)?.()
          unclaim.delete(id)
        }
      }
      stopIdle?.()
      stopIdle = null
      close()
      if (values.constellation === true) {
        const minutes = Number(values.constellationAfter ?? '2') || 2
        stopIdle = motion.idle(
          minutes * 60_000,
          () => {
            // A playing video/recording or a focused embed (YouTube input never
            // reaches this window) isn't idle. Skipping leaves the trigger armed
            // for the next quiet spell.
            const media = Array.from(document.querySelectorAll('video,audio')) as HTMLMediaElement[]
            if (media.some((m) => !m.paused) || document.activeElement?.tagName === 'IFRAME') return
            close()
            closeShow = showConstellation(motion)
          },
          close,
        )
      }
    }

    ctx.ui.registerSettings({
      fields: [
        { key: 'foldToBin', label: 'Crumple into the bin', hint: 'A deleted note folds up and flies to Trash.', type: 'toggle', default: false },
        { key: 'letterToNotes', label: 'Send as a letter', hint: '"That\'s my note" tucks the composer into its pill and sends the note off as a letter to Notes.', type: 'toggle', default: false },
        { key: 'linkThread', label: 'Thread between linked notes', hint: 'Linking a note draws a glowing thread to it (or to the right rail when it isn\'t on screen).', type: 'toggle', default: false },
        { key: 'folderCatch', label: 'Folder catch', hint: 'Moving a note into a folder makes that folder flash, so you see where it went.', type: 'toggle', default: false },
        { key: 'newNoteBeacon', label: 'New-note beacon', hint: 'A new note’s card glows once, so you can spot where it landed.', type: 'toggle', default: false },
        { key: 'starPop', label: 'Star pop', hint: 'Starring a note pops its card; unstarring shrinks it softly.', type: 'toggle', default: false },
        { key: 'tagTick', label: 'Tag tick', hint: 'Changing a note’s tags gives its card a tiny wiggle.', type: 'toggle', default: false },
        { key: 'paneArrive', label: 'Pane arrival', hint: 'Opening a note slides in the pane that received it.', type: 'toggle', default: false },
        { key: 'backFromTrash', label: 'Back from Trash', hint: 'Restoring a note sends a thread to the sidebar Notes link.', type: 'toggle', default: false },
        { key: 'contextSwitch', label: 'Context switch', hint: 'Switching vault or workspace fades the content back in.', type: 'toggle', default: false },
        { key: 'folderSlide', label: 'Folder slide', hint: 'A moved folder settles into its new place in the tree.', type: 'toggle', default: false },
        { key: 'quizSparkle', label: 'Quiz sparkle', hint: 'Finishing a quiz bursts into sparks — more for a better score.', type: 'toggle', default: false },
        { key: 'snappedThread', label: 'Snapped link', hint: 'Deleting a [[link]] while editing snaps a short thread where you typed.', type: 'toggle', default: false },
        { key: 'constellation', label: 'Idle constellation', hint: 'After a quiet spell, drifting constellations fill the screen. Any key or mouse move brings you back.', type: 'toggle', default: false },
        {
          key: 'constellationAfter',
          label: 'Start after',
          type: 'select',
          default: '2',
          options: [
            { value: '1', label: '1 minute' },
            { value: '2', label: '2 minutes' },
            { value: '5', label: '5 minutes' },
            { value: '10', label: '10 minutes' },
          ],
        },
      ],
      onChange: apply,
    })
    // A failed read (storage unavailable) must not reject unhandled at boot — leave
    // both effects off rather than crash plugin init.
    apply((await ctx.storage.get<Record<string, unknown>>('__settings').catch(() => null)) ?? {})
  },
}
