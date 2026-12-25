// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Opens today's, this week's or this month's note, making it the first time.

import { listNoteFields } from '../../core/templates/noteFields'
import { findPeriodNote, periodKey, periodStart, type Period } from '../../core/templates/periodic'
import { getTemplates } from '../../core/templates/templateStore'
import { getGeneralSettings } from '../../hooks/useGeneralSettings'
import { getActiveVaultId } from '../../lib/activeVault'
import { log } from '../../lib/logger'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'
import { makeNoteFromTemplate, type MakeDeps } from './makeNote'
import { getTemplateView, openTemplates } from './templateUiStore'

type Outcome = 'opened' | 'form' | 'failed'
interface Deps { notes: Note[]; create: MakeDeps['create']; update?: MakeDeps['update'] }

/** A second press while one is running must not make a second note. */
const running = new Map<string, Promise<Outcome>>()

export function openPeriodNote(p: Period, deps: Deps): Promise<Outcome> {
  const real = new Date()
  const { weekStart, periodTemplates } = getGeneralSettings()
  const key = periodKey(p, real, weekStart)
  const vaultId = getActiveVaultId()
  const id = `${vaultId} ${key}`
  const pending = running.get(id)
  if (pending) return pending

  // A week or month note is dated by its first day, at the current time.
  const now = periodStart(p, real, weekStart)
  now.setHours(real.getHours(), real.getMinutes(), real.getSeconds(), real.getMilliseconds())

  const run = async (): Promise<Outcome> => {
    let rows
    try {
      rows = await listNoteFields()
    } catch (e) {
      log.warn("Couldn't look for a periodic note", { error: String(e) })
      toast.error("Couldn't look for the note.")
      return 'failed'
    }
    const found = findPeriodNote(rows, deps.notes, vaultId, key)
    if (found) {
      openNoteInWorking(found.id, found.vaultId ?? undefined)
      return 'opened'
    }
    const template = getTemplates().find((t) => t.id === periodTemplates[p])
    if (!template) {
      toast.error('The template for this note is gone. Pick another in Settings → General.')
      return 'failed'
    }
    if (template.fields.length) {
      const view = getTemplateView()
      // Opening it again would empty what has been typed.
      if (!(view?.view === 'form' && view.period?.key === key)) openTemplates({ view: 'form', template, period: { key, now } })
      return 'form'
    }
    try {
      await makeNoteFromTemplate(template, {}, { create: deps.create, update: deps.update, now, period: key })
    } catch (e) {
      log.warn("Couldn't make a periodic note", { error: String(e) })
      toast.error("Couldn't make the note.")
      return 'failed'
    }
    return 'opened'
  }

  const promise = run().finally(() => running.delete(id))
  running.set(id, promise)
  return promise
}
