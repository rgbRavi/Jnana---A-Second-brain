// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Runs one new note's AI fill: holds the note, saves after every section and
// puts the caret back. It only ever replaces the text it wrote itself.

import { rewriteNote } from '../../core/ai/agent/changeOutput'
import { fillSections, type FillRequest } from '../../core/templates/fillSections'
import { composeSections, MAX_SECTIONS } from '../../core/templates/render'
import { eventBus } from '../../lib/eventBus'
import { log } from '../../lib/logger'
import { setEditHold } from '../../lib/noteEditHolds'
import { setNoteFill } from '../../lib/noteFills'
import { toast } from '../../lib/toast'
import type { AiConfig, Note } from '../../types'
import { viewStateByNote } from '../../views/notes/working/noteViewState'

const OWNER = 'template-fill'
const SAVE_FAILED = "Couldn't save what AI wrote."
const CHANGED = 'The note changed, so AI stopped filling it.'
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Takes the hold before it returns; the promise never rejects. */
export async function fillNote(note: Note, r: FillRequest & { caret: number | null }, config: AiConfig): Promise<void> {
  const noteId = note.id
  const stop = new AbortController()
  const total = Math.min(r.sections.length, MAX_SECTIONS)
  let results: (string | undefined)[] = []
  let saved: (string | undefined)[] = [] // what the note on disk holds
  let written = r.body
  let done = 0
  let gaveUp = false // nothing more may be saved
  let changed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const show = () => {
    clearTimeout(timer)
    timer = undefined
    const text = composeSections(r.body, r.sections, results, null).body
    setNoteFill(noteId, { text, done: Math.min(done, total - 1), total }, () => stop.abort())
  }
  const giveUp = () => {
    gaveUp = true
    stop.abort()
  }
  const onDeleted = (p: { id: string }) => {
    if (p.id === noteId) giveUp()
  }

  const save = async () => {
    const values = [...results]
    for (let attempt = 0; !gaveUp; attempt++) {
      let next = written
      let outcome: Awaited<ReturnType<typeof rewriteNote>>
      try {
        outcome = await rewriteNote(noteId, (current) => {
          if (gaveUp) return null
          if (current.content.trim() !== written.trim()) {
            changed = true
            return null
          }
          next = composeSections(r.body, r.sections, values, null).body
          return next.trim() === current.content.trim() ? null : next
        }, OWNER)
      } catch (e) {
        log.warn('Saving an AI section failed', { noteId, error: String(e) })
        toast.error(SAVE_FAILED)
        return giveUp()
      }
      if (changed) {
        toast.info(CHANGED)
        return giveUp()
      }
      if (outcome === 'gone') return giveUp()
      if (outcome === null) {
        written = next
        saved = values
        return
      }
      if (attempt === 20) {
        toast.error(SAVE_FAILED)
        return giveUp()
      }
      await pause(500)
    }
  }

  setEditHold(noteId, OWNER, 'fill', true)
  eventBus.on('note:deleted', onDeleted)
  try {
    show()
    const { warnings } = await fillSections(r, config, {
      signal: stop.signal,
      onText: (live) => {
        results = [...live]
        timer ??= setTimeout(show, 100)
      },
      onSection: async (finished) => {
        results = [...finished]
        await save()
        done++
        if (!gaveUp) show()
      },
    })
    if (!gaveUp && warnings.length) toast.info(warnings.join(' '))
  } catch (e) {
    if (!gaveUp) toast.error(`AI couldn't fill the rest of the note: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    clearTimeout(timer)
    eventBus.off('note:deleted', onDeleted)
    const { caret } = composeSections(r.body, r.sections, saved, r.caret)
    if (caret !== null && !changed) viewStateByNote.set(noteId, { anchor: caret, head: caret, scrollTop: 0 })
    // Let the app render the last save first, so the editor doesn't open on the older text.
    await pause(0)
    setNoteFill(noteId, null)
    setEditHold(noteId, OWNER, 'fill', false)
  }
}
