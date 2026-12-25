// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The answers a note was made with, editable. They're data beside the note:
// its text is never rewritten.

import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { registerCloseFlush } from '../../core/closeGuard'
import { getNoteFields, setNoteFields } from '../../core/templates/noteFields'
import { isHiddenKey } from '../../core/templates/periodic'
import { answerProblem, answerText } from '../../core/templates/tableAnswer'
import type { Answers, FieldValue, TemplateField } from '../../core/templates/template'
import type { AnswerMoves } from '../../core/templates/templateStore'
import { useNoteTemplates } from '../../hooks/useNoteTemplates'
import { eventBus } from '../../lib/eventBus'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { FieldInput } from '../templates/FieldInput'
import fieldStyles from '../templates/Templates.module.css'
import styles from './RightRail.module.css'

export function TemplateAnswers({ noteId, notes }: { noteId: string; notes: Note[] }) {
  const templates = useNoteTemplates()
  const [templateId, setTemplateId] = useState<string | null>(null)
  /** What's on screen, ahead of what's saved while a box is being typed in. */
  const [draft, setDraft] = useState<Answers>({})
  const draftRef = useRef<Answers>({})
  const saved = useRef<Answers>({})
  const owner = useRef<string | null>(null)
  const fieldsRef = useRef<TemplateField[]>([])
  /** Set while saved answers are being moved or removed elsewhere; nothing is written until it settles. */
  const rewrite = useRef<Promise<Map<string, string | null>> | null>(null)
  const rewrites = useRef(0)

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
    // Also runs after unmount: the flush waits for it.
    const reload = async (moves: Map<string, string | null>) => {
      try {
        const row = await getNoteFields(noteId)
        if (!row) return
        const next = { ...row.answers }
        const drafts = draftRef.current
        for (const key of new Set([...Object.keys(drafts), ...Object.keys(saved.current)])) {
          if (drafts[key] === saved.current[key]) continue
          const to = moves.has(key) ? moves.get(key) : key
          if (!to) continue
          const value = drafts[key]
          if (value === undefined) delete next[to]
          else next[to] = value
        }
        owner.current = row.templateId
        saved.current = row.answers
        display(next)
      } catch {
        owner.current = null // Better no writes than old ones.
        toast.error("Couldn't read this note's template answers.")
      }
    }
    const onRewriting = (e: { templateId: string; moves: AnswerMoves; done: Promise<boolean> }) => {
      if (owner.current && e.templateId !== owner.current) return
      rewrites.current++
      const pending: Promise<Map<string, string | null>> = Promise.all([rewrite.current, e.done]).then(async ([, ok]) => {
        const moves = new Map(ok ? e.moves : [])
        await reload(moves)
        if (rewrite.current === pending) rewrite.current = null
        return moves
      })
      rewrite.current = pending
    }
    eventBus.on('note:fields-changed', onChanged)
    eventBus.on('note:fields-rewriting', onRewriting)
    return () => {
      live = false
      eventBus.off('note:fields-changed', onChanged)
      eventBus.off('note:fields-rewriting', onRewriting)
    }
  }, [noteId, display])

  /** Saves one key, leaving other boxes that are still being typed in alone. */
  const commit = useCallback(async (key: string) => {
    if (rewrite.current) {
      const to = (await rewrite.current).get(key)
      if (to === null) return
      key = to ?? key
    }
    const version = rewrites.current
    const value = draftRef.current[key]
    const before = saved.current[key]
    if (!owner.current || value === before) return
    const field = fieldsRef.current.find((f) => f.key === key)
    const problem = field && answerProblem(field, value)
    if (problem) return void toast.error(problem) // what was typed stays on screen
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
      // After a rewrite the old key may be gone; the reload has what's saved.
      if (version === rewrites.current) {
        saved.current = put(saved.current, before)
        display(put(draftRef.current, before))
      }
      toast.error("Couldn't save the answer.")
    }
  }, [noteId, display])

  // A box left without blurring (a tab switched by keyboard, the window closed) still saves.
  useEffect(() => {
    const flush = async () => {
      await rewrite.current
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
  fieldsRef.current = fields
  const extra = Object.keys(draft).filter((k) => !isHiddenKey(k) && !fields.some((f) => f.key === k))
  if (!fields.length && !extra.length) return null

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
        const typed = f.type === 'text' || f.type === 'longtext' || f.type === 'table' || f.type === 'number' || f.type === 'date'
        return (
          // Moving to a toolbar button of the same field isn't leaving it.
          <div key={f.key} onBlur={typed ? (e) => { if (!e.currentTarget.contains(e.relatedTarget)) void commit(f.key) } : undefined}>
            <FieldInput field={f} value={draft[f.key]} notes={notes} onChange={(v) => change(f.key, v, !typed)} />
            {draft[f.key] === undefined && (f.type === 'note' || f.type === 'file') && <span className={fieldStyles.hint}>—</span>}
          </div>
        )
      })}
      {extra.map((key) => {
        const value = draft[key]
        // By the saved type: a half-typed number must not swap the box out from under the cursor.
        const numeric = typeof saved.current[key] === 'number'
        return (
          <div key={key} className={fieldStyles.chosen}>
            <label className={fieldStyles.label} htmlFor={`answer-${key}`}>{key}</label>
            {/* A deleted template's text answers can still be edited; a removed field's can only be removed. */}
            {!template && numeric && typeof value !== 'object' && (
              <input
                id={`answer-${key}`}
                className={fieldStyles.input}
                value={value}
                onChange={(e) => change(key, Number.isFinite(Number(e.target.value)) && e.target.value !== '' ? Number(e.target.value) : e.target.value, false)}
                onBlur={() => void commit(key)}
              />
            )}
            {/* An <input> would drop a long answer's line breaks. */}
            {!template && !numeric && typeof value === 'string' && (
              <textarea id={`answer-${key}`} rows={1} className={fieldStyles.input} value={value} onChange={(e) => change(key, e.target.value, false)} onBlur={() => void commit(key)} />
            )}
            {(template || typeof value === 'object') && <span id={`answer-${key}`} className={fieldStyles.chosenName}>{answerText(value)}</span>}
            {template && remove(key)}
          </div>
        )
      })}
      <p className={fieldStyles.hint}>Changing an answer doesn't change the note's text.</p>
    </section>
  )
}
