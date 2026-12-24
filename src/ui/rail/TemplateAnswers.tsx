// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The answers a note was made with, editable. They're data beside the note:
// its text is never rewritten.

import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { registerCloseFlush } from '../../core/closeGuard'
import { getNoteFields, setNoteFields } from '../../core/templates/noteFields'
import type { Answers, FieldValue, TemplateField } from '../../core/templates/template'
import { useNoteTemplates } from '../../hooks/useNoteTemplates'
import { eventBus } from '../../lib/eventBus'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { FieldInput } from '../templates/FieldInput'
import fieldStyles from '../templates/Templates.module.css'
import styles from './RightRail.module.css'

const show = (v: FieldValue) => (typeof v !== 'object' ? String(v) : 'title' in v ? v.title : v.name)

export function TemplateAnswers({ noteId, notes }: { noteId: string; notes: Note[] }) {
  const templates = useNoteTemplates()
  const [templateId, setTemplateId] = useState<string | null>(null)
  /** What's on screen, ahead of what's saved while a box is being typed in. */
  const [draft, setDraft] = useState<Answers>({})
  const draftRef = useRef<Answers>({})
  const saved = useRef<Answers>({})
  const owner = useRef<string | null>(null)

  const display = useCallback((next: Answers) => {
    draftRef.current = next
    setDraft(next)
  }, [])

  useEffect(() => {
    let live = true
    const load = () =>
      void getNoteFields(noteId)
        .then((row) => {
          if (!live || !row) return
          owner.current = row.templateId
          saved.current = row.answers
          display(row.answers)
          setTemplateId(row.templateId)
        })
        .catch(() => toast.error("Couldn't read this note's template answers."))
    load()
    const onChanged = (e: { noteId: string }) => {
      // Our own writes already show; this is for the ones made elsewhere.
      if (e.noteId === noteId && !owner.current) load()
    }
    eventBus.on('note:fields-changed', onChanged)
    return () => {
      live = false
      eventBus.off('note:fields-changed', onChanged)
    }
  }, [noteId, display])

  /** Saves one key, leaving other boxes that are still being typed in alone. */
  const commit = useCallback(async (key: string) => {
    const value = draftRef.current[key]
    const before = saved.current[key]
    if (!owner.current || value === before) return
    const put = (to: Answers, v: FieldValue | undefined) => {
      const next = { ...to }
      if (v === undefined) delete next[key]
      else next[key] = v
      return next
    }
    saved.current = put(saved.current, value)
    try {
      await setNoteFields({ noteId, templateId: owner.current, answers: saved.current })
    } catch {
      saved.current = put(saved.current, before)
      display(put(draftRef.current, before))
      toast.error("Couldn't save the answer.")
    }
  }, [noteId, display])

  // A box left without blurring (a tab switched by keyboard, the window closed) still saves.
  useEffect(() => {
    const flush = async () => {
      for (const key of new Set([...Object.keys(draftRef.current), ...Object.keys(saved.current)])) await commit(key)
    }
    const unregister = registerCloseFlush(flush)
    return () => {
      unregister()
      void flush()
    }
  }, [commit])

  if (!templateId) return null
  const template = templates.find((t) => t.id === templateId)
  const fields: TemplateField[] = template?.fields ?? []
  const extra = Object.keys(draft).filter((k) => !fields.some((f) => f.key === k))

  const change = (key: string, value: FieldValue | undefined, now: boolean) => {
    const next = { ...draftRef.current }
    if (value === undefined) delete next[key]
    else next[key] = value
    display(next)
    if (now) void commit(key)
  }

  const remove = (key: string) => (
    <button type="button" className={fieldStyles.iconButton} title={`Remove ${key}`} aria-label={`Remove ${key}`} onClick={() => change(key, undefined, true)}>
      <X size={14} aria-hidden />
    </button>
  )

  return (
    <section className={styles.section} aria-label="Template answers">
      <div className={styles.sectionTitle}>Template answers</div>
      {fields.map((f) => {
        const typed = f.type === 'text' || f.type === 'number' || f.type === 'date'
        return (
          <div key={f.key} onBlur={typed ? () => void commit(f.key) : undefined}>
            <FieldInput field={f} value={draft[f.key]} notes={notes} onChange={(v) => change(f.key, v, !typed)} />
            {draft[f.key] === undefined && (f.type === 'note' || f.type === 'file') && <span className={fieldStyles.hint}>—</span>}
          </div>
        )
      })}
      {extra.map((key) => {
        const value = draft[key]
        return (
          <div key={key} className={fieldStyles.chosen}>
            <label className={fieldStyles.label} htmlFor={`answer-${key}`}>{key}</label>
            {/* A deleted template's text answers can still be edited; a removed field's can only be removed. */}
            {!template && typeof value !== 'object'
              ? (
                <input
                  id={`answer-${key}`}
                  className={fieldStyles.input}
                  value={value}
                  onChange={(e) => change(key, typeof value === 'number' && Number.isFinite(Number(e.target.value)) && e.target.value !== '' ? Number(e.target.value) : e.target.value, false)}
                  onBlur={() => void commit(key)}
                />
              )
              : <span id={`answer-${key}`} className={fieldStyles.chosenName}>{show(value)}</span>}
            {template && remove(key)}
          </div>
        )
      })}
      <p className={fieldStyles.hint}>Changing an answer doesn't change the note's text.</p>
    </section>
  )
}
