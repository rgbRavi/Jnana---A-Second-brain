// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The one templates modal: picker, form and editor, mounted in the app shell.

import { useGlass } from '../../lib/glass/glass'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { useNotesContext } from '../../context/NotesContext'
import { listNoteFields } from '../../core/templates/noteFields'
import { findPeriodNote } from '../../core/templates/periodic'
import { reportUnfilled, resolvePlaceholders } from '../../core/templates/placeholders'
import { renderTemplate } from '../../core/templates/render'
import type { Answers, NoteTemplate, TemplateField } from '../../core/templates/template'
import { getActiveVaultId } from '../../lib/activeVault'
import { toast } from '../../lib/toast'
import { openNoteInWorking } from '../../views/notes/working/useWorkingLayout'
import { makeNoteFromTemplate } from './makeNote'
import { notesUnloaded } from './openPeriodNote'
import { TemplateEditor } from './TemplateEditor'
import { TemplateForm } from './TemplateForm'
import { TemplatePicker } from './TemplatePicker'
import { backToPicker, closeTemplates, getTemplateView, openTemplates, restoreTemplateFocus, subscribeTemplateView, type InsertInto } from './templateUiStore'
import styles from './Templates.module.css'

const FOCUSABLE = 'button:not([disabled]), a[href], input, textarea, summary, [tabindex]:not([tabindex="-1"])'

function trapTab(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'Tab') return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE))
  const edge = e.shiftKey ? items[0] : items[items.length - 1]
  if (items.length && document.activeElement === edge) {
    e.preventDefault()
    ;(e.shiftKey ? items[items.length - 1] : items[0]).focus()
  }
}

export function TemplatesHost() {
  const state = useSyncExternalStore(subscribeTemplateView, getTemplateView)
  const open = !!state
  const { notes, loading, error, create, update } = useNotesContext()
  const navigate = useNavigate()
  const creating = useRef(false)
  const modalRef = useRef<HTMLDivElement>(null)
  useGlass(modalRef, 'float', !!state)

  // A view with no autofocused control (a form that starts with a choice) must still hold focus.
  useEffect(() => {
    const modal = modalRef.current
    if (modal && !modal.contains(document.activeElement)) modal.querySelector<HTMLElement>(FOCUSABLE)?.focus()
  }, [state?.key])

  useEffect(() => {
    if (!open) return
    return () => restoreTemplateFocus()
  }, [open])

  if (!state) return null

  const make = async (t: NoteTemplate, answers: Answers) => {
    const period = state.view === 'form' ? state.period : undefined
    // The form stays open with its answers, to be sent again.
    if (period && notesUnloaded(loading, error)) return
    // Looked for again: it may have been made while the form was open.
    const found = period && findPeriodNote(await listNoteFields(), notes, getActiveVaultId(), period.key)
    if (found) {
      openNoteInWorking(found.id, found.vaultId ?? undefined)
      toast.info('That note already exists, so it was opened.')
    } else {
      await makeNoteFromTemplate(t, answers, { create, update, now: period?.now, period: period?.key })
    }
    closeTemplates()
    navigate('/notes')
  }

  const insert: InsertInto | undefined = state.view === 'edit' ? undefined : state.insert
  // Inserted text isn't a note made from the template: no files are asked for and no answers kept.
  const asked = (t: NoteTemplate): TemplateField[] => (insert ? t.fields.filter((f) => f.type !== 'file') : t.fields)
  const use = async (t: NoteTemplate, answers: Answers) => {
    if (!insert) return make(t, answers)
    const now = new Date()
    // Only the body is inserted, so the title's placeholders aren't called.
    const { values, failed } = await resolvePlaceholders({ ...t, title: '' }, now)
    // Closed while a plugin was answering: nothing is inserted.
    if (getTemplateView()?.key !== state.key) return
    const { body, caret, sections } = renderTemplate(t, answers, now, values)
    reportUnfilled(failed)
    closeTemplates()
    if (sections.length) toast('AI sections are only filled in a new note.')
    insert(body, caret)
  }

  const view = () => {
    if (state.view === 'edit') {
      return <TemplateEditor key={state.key} template={state.template} notes={notes} onDone={backToPicker} />
    }
    if (state.view === 'form') {
      return (
        <TemplateForm
          key={state.key}
          template={state.template}
          fields={asked(state.template)}
          notes={notes}
          submitLabel={insert ? 'Insert' : 'Create'}
          onBack={() => openTemplates({ view: 'pick', insert })}
          onSubmit={(answers) => use(state.template, answers)}
        />
      )
    }
    return (
      <TemplatePicker
        key={state.key}
        onClose={closeTemplates}
        onChoose={(t) => {
          if (asked(t).length) return openTemplates({ view: 'form', template: t, insert })
          if (creating.current) return
          creating.current = true
          void use(t, {})
            .catch(() => toast.error("Couldn't make the note."))
            .finally(() => { creating.current = false })
        }}
      />
    )
  }

  return (
    <div data-fx-overlay className={styles.overlay}>
      <div ref={modalRef} className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="templates-title" onKeyDown={trapTab}>
        {view()}
      </div>
    </div>
  )
}
