// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowUp, Sparkles, X } from 'lucide-react'
import { loadAiConfig } from '../../core/ai/config'
import { draftTemplate } from '../../core/templates/draftTemplate'
import { countFieldAnswers, removeFieldAnswers } from '../../core/templates/noteFields'
import { composeSections, countSections, MAX_SECTIONS, placeholdersIn, removePlaceholder, renamePlaceholder, renderTemplate, tableText } from '../../core/templates/render'
import { listPlaceholders, subscribePlaceholders } from '../../core/templates/placeholders'
import {
  FIELD_TYPES, KEY_PATTERN, keyFromLabel, LIMITS, RESERVED_KEYS, validateTemplate, WORKSPACE_KINDS,
  type Answers, type FieldType, type NoteTemplate, type TemplateField, type WorkspaceKind,
} from '../../core/templates/template'
import { saveTemplate } from '../../core/templates/templateStore'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { showChoiceDialog, showConfirmDialog } from '../../lib/dialog'
import { firstGrapheme } from '../../lib/firstGrapheme'
import { plural } from '../../lib/plural'
import { toast } from '../../lib/toast'
import { noteDisplayTitle } from '../../lib/noteTypes'
import type { AiConfig, Note } from '../../types'
import type { LiveEditorHandle } from '../editor/LiveEditor'
import { NoteView } from '../editor/NoteRenderer'
import { SettingSelect, SettingToggle } from '../settings/SettingControls'
import { FieldInput } from './FieldInput'
import { NotePicker } from './NotePicker'
import { BODY_HIDDEN, commitTyping, RichText } from './RichText'
import styles from './Templates.module.css'

const TYPE_LABELS: Record<FieldType, string> = { text: 'Text', longtext: 'Long text', number: 'Number', date: 'Date', choice: 'Choice', note: 'Note', file: 'File', table: 'Table' }
const KIND_LABELS: Record<WorkspaceKind, string> = {
  research: 'Research Project', course: 'University Course', writing: 'Writing Project', kb: 'Knowledge Base', personal: 'Personal',
}
const BUILTIN_PLACEHOLDERS = ['title', 'date', 'time', 'cursor']
const AI_PROMPT = 'What to write here'

interface FieldForm {
  uid: number
  /** The key answers are saved under; absent for a field that isn't saved yet. */
  orig?: string
  key: string
  label: string
  type: FieldType
  required: boolean
  options: string // one per line
  columns: string // one per line
  default: string
  /** The label was typed here, so a new field's key follows it. */
  touched?: boolean
}
interface Form {
  name: string
  icon: string
  description: string
  fields: FieldForm[]
  title: string
  body: string
  workspaceKinds: WorkspaceKind[]
}

let nextUid = 1
const toFieldForm = (f: TemplateField, saved: boolean): FieldForm => ({
  uid: nextUid++,
  orig: saved ? f.key : undefined,
  key: f.key,
  label: f.label,
  type: f.type,
  required: f.required,
  options: (f.options ?? []).join('\n'),
  columns: (f.columns ?? []).join('\n'),
  default: f.default ?? '',
})
const toForm = (t?: NoteTemplate): Form => ({
  name: t?.name ?? '',
  icon: t?.icon ?? '📄',
  description: t?.description ?? '',
  fields: (t?.fields ?? []).map((f) => toFieldForm(f, !!t?.id)),
  title: t?.title ?? '',
  // The editor keeps \n only: an imported \r\n would otherwise read as a change.
  body: (t?.body ?? '').replace(/\r\n?/g, '\n'),
  workspaceKinds: t?.workspaceKinds ?? [],
})

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

const otherKeys = (form: Form, uid: number) => form.fields.filter((f) => f.uid !== uid).map((f) => f.key)

/** Sets a field's key and renames its placeholder with it. */
function withKey(form: Form, uid: number, key: string): Form {
  const from = form.fields.find((f) => f.uid === uid)?.key
  return {
    ...form,
    fields: form.fields.map((f) => (f.uid === uid ? { ...f, key } : f)),
    title: from ? renamePlaceholder(form.title, from, key) : form.title,
    body: from ? renamePlaceholder(form.body, from, key) : form.body,
  }
}

/** A new field's key follows its label. On leaving the box, not per keystroke:
 *  a half-typed key could capture a placeholder that was already in the text. */
function withKeyFromLabel(form: Form, uid: number): Form {
  const f = form.fields.find((x) => x.uid === uid)
  if (!f || f.orig !== undefined || !f.label.trim() || (f.key && !f.touched)) return form
  const key = keyFromLabel(f.label, otherKeys(form, uid))
  return key === f.key ? form : withKey(form, uid, key)
}

const toTemplate = (form: Form, id: string, source: NoteTemplate['source']) => ({
  id,
  version: 1,
  source,
  name: form.name,
  icon: form.icon,
  description: form.description,
  fields: form.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    required: f.required,
    options: f.type === 'choice' ? lines(f.options) : undefined,
    columns: f.type === 'table' ? lines(f.columns) : undefined,
    default: f.default || undefined,
  })),
  title: form.title,
  body: form.body,
  workspaceKinds: form.workspaceKinds,
})

/** The placeholder of a saved field: applied on leaving the box. */
function KeyInput({ value, taken, label, onCommit }: { value: string; taken: string[]; label: string; onCommit: (key: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    if (draft === value) return setError('')
    if (!KEY_PATTERN.test(draft) || RESERVED_KEYS.includes(draft) || taken.includes(draft)) {
      return setError(`"${draft}" can't be used: start with a letter, use a-z, 0-9 and _, and pick a name that isn't taken or reserved.`)
    }
    setError('')
    onCommit(draft)
  }
  return (
    <label className={styles.field}>
      <span className={styles.label}>Placeholder</span>
      <input
        className={styles.input}
        aria-label={`Placeholder for ${label}`}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
      />
      {error && <span className={styles.error} role="alert">{error}</span>}
    </label>
  )
}

/** A draft replaces the form. A field keeps its saved answers only if its key survives. */
function fromDraft(draft: NoteTemplate, current: Form, savedKeys: string[]): Form {
  const next = toForm(draft)
  const origOf = (key: string) => {
    const kept = current.fields.find((f) => f.key === key && f.orig !== undefined)
    if (kept) return kept.orig
    return savedKeys.includes(key) && !current.fields.some((f) => f.orig === key) ? key : undefined
  }
  return { ...next, fields: next.fields.map((f) => ({ ...f, orig: origOf(f.key) })), workspaceKinds: current.workspaceKinds }
}

/** "Draft with AI" / "Revise with AI". */
function DraftBox({ revising, notes, onDraft }: {
  revising: boolean
  notes: Note[]
  onDraft: (description: string, learnFrom: Note[], config: AiConfig) => Promise<string[]>
}) {
  const id = useId()
  const [config, setConfig] = useState<AiConfig | null>(null)
  const [describe, setDescribe] = useState('')
  const [learnFrom, setLearnFrom] = useState<Note[]>([])
  const [drafting, setDrafting] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  useEffect(() => {
    let live = true
    loadAiConfig().then((c) => live && setConfig(c)).catch(() => {})
    return () => { live = false }
  }, [])

  const aiOff = !config?.enabled
  const draft = async () => {
    if (!config) return
    setDrafting(true)
    setErrors([])
    try {
      const problems = await onDraft(describe.trim(), learnFrom, config)
      setErrors(problems)
      if (!problems.length) setDescribe('')
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)])
    } finally {
      setDrafting(false)
    }
  }

  return (
    <div className={styles.describe}>
      <label htmlFor={`${id}-describe`} className={styles.aiLabel}>
        <Sparkles size={13} aria-hidden />
        {revising ? 'Revise with AI' : 'Draft with AI'}
      </label>
      <span className={styles.hint}>Fills in this form. Nothing is saved until you press Save.</span>
      <textarea
        id={`${id}-describe`}
        className={styles.textarea}
        value={describe}
        placeholder={revising ? 'e.g. Add a section for open questions' : 'e.g. A template for my chemistry lab reports'}
        onChange={(e) => setDescribe(e.target.value)}
      />
      <span className={styles.label}>Learn from notes</span>
      {learnFrom.map((n) => (
        <span key={n.id} className={styles.chosen}>
          <span className={styles.chosenName}>{noteDisplayTitle(n)}</span>
          <button type="button" className={styles.iconButton} title={`Remove ${noteDisplayTitle(n)}`} aria-label={`Remove ${noteDisplayTitle(n)}`} onClick={() => setLearnFrom((l) => l.filter((x) => x.id !== n.id))}>
            <X size={14} aria-hidden />
          </button>
        </span>
      ))}
      {learnFrom.length < 5 && (
        <NotePicker
          notes={notes.filter((n) => !n.kind && !learnFrom.some((x) => x.id === n.id))}
          ariaLabel="Learn from notes"
          onPick={(n) => setLearnFrom((l) => [...l, n])}
        />
      )}
      {errors.length > 0 && <ul className={styles.errors} role="alert">{errors.map((m) => <li key={m}>{m}</li>)}</ul>}
      {config && aiOff && <span className={styles.hint}>Turn on AI in Settings → AI to draft a template.</span>}
      <button
        type="button"
        className={styles.primary}
        disabled={aiOff || drafting || (!describe.trim() && !learnFrom.length)}
        title={aiOff ? 'Turn on AI in Settings → AI to draft a template.' : 'Fill the form. Nothing is saved.'}
        onClick={() => void draft()}
      >
        {drafting ? (revising ? 'Revising…' : 'Drafting…') : revising ? 'Revise' : 'Draft'}
      </button>
    </div>
  )
}

function Preview({ form, notes, onCancel }: { form: Form; notes: Note[]; onCancel: () => void }) {
  const [answers, setAnswers] = useState<Answers>({})
  const v = validateTemplate(toTemplate({ ...form, name: form.name || 'Preview' }, '', 'user'))
  if (!v.ok) return <p className={styles.hint} role="status">Fix these to preview: {v.errors.join(' ')}</p>
  const { fields } = v.template
  // An unanswered field prints as its label; a table, as one row of dots.
  const blank = (f: TemplateField) => (f.type === 'table' ? { columns: f.columns!, rows: [f.columns!.map(() => '…')] } : f.label)
  const shown = { ...Object.fromEntries(fields.map((f) => [f.key, blank(f)])), ...answers }
  const rendered = renderTemplate(v.template, shown, new Date())
  const { title } = rendered
  const { body } = composeSections(rendered.body, rendered.sections, rendered.sections.map((s) => `*AI writes: ${s.instruction}*`), null)
  return (
    <div className={styles.preview}>
      {fields.map((f) => (
        <FieldInput
          key={f.key}
          field={f}
          value={answers[f.key]}
          notes={notes}
          onCancel={onCancel}
          onChange={(value) => setAnswers((a) => {
            const next = { ...a }
            if (value === undefined) delete next[f.key]
            else next[f.key] = value
            return next
          })}
        />
      ))}
      <h3 className={styles.previewTitle}>{title || 'Untitled'}</h3>
      <NoteView note={{ id: 'template-preview', title, content: body, tags: [], createdAt: 0, updatedAt: 0 }} />
    </div>
  )
}

export function TemplateEditor({ template, notes, onDone }: { template?: NoteTemplate; notes: Note[]; onDone: () => void }) {
  const [initial] = useState(() => toForm(template))
  const fromPlugins = useSyncExternalStore(subscribePlaceholders, listPlaceholders)
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState<string[]>([])
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const savedKeys = template?.id ? template.fields.map((f) => f.key) : []
  const formRef = useRef(form)
  formRef.current = form
  const bodyRef = useRef<LiveEditorHandle>(null)
  // An untouched box reports a caret at 0; a section then belongs at the end.
  const bodyUsed = useRef(false)

  const addSection = () => {
    const box = bodyRef.current!
    if (!bodyUsed.current) box.setViewState({ anchor: form.body.length, head: form.body.length, scrollTop: 0 })
    box.insertAtCursor(`<<ai: ${AI_PROMPT}>>`)
    const at = box.getViewState()!
    const end = at.head - '>>'.length
    box.setViewState({ ...at, anchor: end - AI_PROMPT.length, head: end })
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  const patch = (uid: number, p: Partial<FieldForm>) =>
    setForm((f) => ({ ...f, fields: f.fields.map((x) => (x.uid === uid ? { ...x, ...p } : x)) }))

  const requestClose = async () => {
    if (savingRef.current) return
    commitTyping()
    if (JSON.stringify(formRef.current) !== JSON.stringify(initial)) {
      const ok = await showConfirmDialog({ title: 'Discard changes?', message: 'Your changes to this template will be lost.', confirmLabel: 'Discard', danger: true })
      if (!ok) return
    }
    onDone()
  }
  useEscapeKey(() => void requestClose())

  const move = (index: number, by: -1 | 1) =>
    setForm((f) => {
      const fields = [...f.fields]
      ;[fields[index], fields[index + by]] = [fields[index + by], fields[index]]
      return { ...f, fields }
    })

  const removeField = async (field: FieldForm) => {
    let strip = false
    if (field.key && placeholdersIn(`${form.title}\n${form.body}`).includes(field.key)) {
      const choice = await showChoiceDialog({
        title: `Remove ${field.label || field.key}`,
        message: `{{${field.key}}} is still used in the text.`,
        options: [
          { value: 'strip', label: 'Remove it from the text too', primary: true },
          { value: 'leave', label: 'Leave it' },
        ],
      })
      if (!choice) return
      strip = choice === 'strip'
    }
    setForm((f) => ({
      ...f,
      fields: f.fields.filter((x) => x.uid !== field.uid),
      title: strip ? removePlaceholder(f.title, field.key) : f.title,
      body: strip ? removePlaceholder(f.body, field.key) : f.body,
    }))
  }

  /** Saved answers of removed fields are kept unless the user says otherwise. */
  const offerToRemoveAnswers = async (id: string, keys: string[]) => {
    try {
      const count = await countFieldAnswers(id, keys)
      if (!count) return
      const choice = await showChoiceDialog({
        title: 'Answers to removed fields',
        message: `${plural(count, 'note')} saved an answer to a field you removed.`,
        options: [
          { value: 'keep', label: 'Keep the answers', primary: true },
          { value: 'remove', label: `Also remove them from ${plural(count, 'note')}` },
        ],
        cancelLabel: 'Keep',
      })
      if (choice === 'remove') await removeFieldAnswers(id, keys)
    } catch {
      toast.error("The template was saved, but the old answers weren't removed.")
    }
  }

  const save = async () => {
    if (savingRef.current) return
    commitTyping()
    const typed = formRef.current
    const ready = typed.fields.reduce((f, x) => (x.key ? f : withKeyFromLabel(f, x.uid)), typed)
    const v = validateTemplate(toTemplate(ready, template?.id ?? '', template?.source ?? 'user'))
    setErrors(v.ok ? [] : v.errors)
    if (!v.ok) return
    savingRef.current = true
    setSaving(true)
    const renames = ready.fields.flatMap((f): [string, string][] => (f.orig && f.orig !== f.key ? [[f.orig, f.key]] : []))
    // A key still in use, under this field or another, keeps its answers.
    const removed = savedKeys.filter((k) => !ready.fields.some((f) => f.orig === k || f.key === k))
    try {
      const saved = await saveTemplate(v.template, renames)
      if (removed.length) await offerToRemoveAnswers(saved.id, removed)
      onDone()
    } catch {
      toast.error("Couldn't save the template.")
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  // Once there is a body (editing, or after a first draft), the AI revises rather than starting over.
  const revising = form.body.trim() !== ''
  const draft = async (description: string, learnFrom: Note[], config: AiConfig) => {
    const current = revising
      ? (toTemplate(form, template?.id ?? '', template?.source ?? 'user') as NoteTemplate)
      : undefined
    const r = await draftTemplate({ description, notes: learnFrom, current }, config)
    if (!r.ok) return r.errors
    setForm((f) => fromDraft(r.template, f, savedKeys))
    setErrors([])
    return []
  }

  const keys = form.fields.map((f) => f.key)
  const unknown = placeholdersIn(`${form.title}\n${form.body}`).filter((k) => !keys.includes(k) && !BUILTIN_PLACEHOLDERS.includes(k) && !fromPlugins.some((p) => p.name === k))

  return (
    <div className={styles.view}>
      <div className={styles.header}>
        <h2 className={styles.title} id="templates-title">{template?.id ? 'Edit template' : 'New template'}</h2>
      </div>
      <div className={styles.body}>
        <div className={styles.row}>
          <label className={styles.field}>
            <span className={styles.label}>Icon</span>
            <input className={`${styles.input} ${styles.iconInput}`} aria-label="Icon (one emoji)" value={form.icon} onChange={(e) => set('icon', firstGrapheme(e.target.value))} />
          </label>
          <label className={`${styles.field} ${styles.grow}`}>
            <span className={styles.label}>Name</span>
            <input className={styles.input} value={form.name} maxLength={LIMITS.name} autoFocus onChange={(e) => set('name', e.target.value)} />
          </label>
        </div>
        <label className={styles.field}>
          <span className={styles.label}>Description</span>
          <input className={styles.input} value={form.description} maxLength={LIMITS.description} onChange={(e) => set('description', e.target.value)} />
        </label>

        <DraftBox revising={revising} notes={notes} onDraft={draft} />

        <fieldset className={styles.group}>
          <legend className={styles.label}>Fields</legend>
          {form.fields.map((f, i) => {
            const name = f.label || `field ${i + 1}`
            return (
              <div key={f.uid} className={styles.fieldRow} role="group" aria-label={name}>
                <div className={styles.row}>
                  <label className={`${styles.field} ${styles.grow}`}>
                    <span className={styles.label}>Label</span>
                    <input
                      className={styles.input}
                      value={f.label}
                      maxLength={LIMITS.label}
                      onChange={(e) => patch(f.uid, { label: e.target.value, touched: true })}
                      onBlur={() => setForm((x) => withKeyFromLabel(x, f.uid))}
                    />
                  </label>
                  <div className={styles.field}>
                    <span className={styles.label}>Type</span>
                    <SettingSelect
                      ariaLabel={`Type of ${name}`}
                      value={f.type}
                      onChange={(type) => patch(f.uid, { type: type as FieldType, default: '', columns: type === 'table' && !f.columns ? 'Column 1\nColumn 2' : f.columns })}
                      options={FIELD_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))}
                    />
                  </div>
                  <button type="button" className={styles.iconButton} title={`Move ${name} up`} aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} aria-hidden /></button>
                  <button type="button" className={styles.iconButton} title={`Move ${name} down`} aria-label={`Move ${name} down`} disabled={i === form.fields.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} aria-hidden /></button>
                  <button type="button" className={styles.iconButton} title={`Remove ${name}`} aria-label={`Remove ${name}`} onClick={() => void removeField(f)}><X size={14} aria-hidden /></button>
                </div>
                {f.orig !== undefined
                  ? <KeyInput value={f.key} label={name} taken={otherKeys(form, f.uid)} onCommit={(key) => setForm((x) => withKey(x, f.uid, key))} />
                  : f.key && <p className={styles.hint}>Placeholder: <code>{`{{${f.key}}}`}</code></p>}
                {f.type === 'choice' && (
                  <label className={styles.field}>
                    <span className={styles.label}>Options, one per line</span>
                    <textarea className={styles.textarea} value={f.options} onChange={(e) => patch(f.uid, { options: e.target.value })} />
                  </label>
                )}
                {f.type === 'table' && (
                  <label className={styles.field}>
                    <span className={styles.label}>Columns, one per line</span>
                    <textarea className={styles.textarea} value={f.columns} onChange={(e) => patch(f.uid, { columns: e.target.value })} />
                  </label>
                )}
                {f.type !== 'note' && f.type !== 'file' && f.type !== 'table' && (
                  <label className={styles.field}>
                    <span className={styles.label}>{f.type === 'date' ? "Default ('today' or YYYY-MM-DD)" : 'Default'}</span>
                    {f.type === 'longtext'
                      ? <textarea className={styles.textarea} value={f.default} onChange={(e) => patch(f.uid, { default: e.target.value })} />
                      : <input className={styles.input} value={f.default} onChange={(e) => patch(f.uid, { default: e.target.value })} />}
                  </label>
                )}
                <SettingToggle checked={f.required} onChange={(required) => patch(f.uid, { required })} label="Required" />
              </div>
            )
          })}
          <button
            type="button"
            className={styles.secondary}
            disabled={form.fields.length >= LIMITS.fields}
            onClick={() => set('fields', [...form.fields, toFieldForm({ key: '', label: '', type: 'text', required: false }, false)])}
          >
            Add field
          </button>
        </fieldset>

        <label className={styles.field}>
          <span className={styles.label}>Title</span>
          <input className={styles.input} value={form.title} maxLength={LIMITS.title} placeholder="{{course}} — Lecture {{number}}" onChange={(e) => set('title', e.target.value)} />
        </label>
        <div className={styles.field} onFocus={() => { bodyUsed.current = true }}>
          <span className={styles.label}>Body</span>
          <RichText ref={bodyRef} tall value={form.body} onChange={(body) => set('body', body)} ariaLabel="Body" notes={notes} hiddenCommands={BODY_HIDDEN} onCancel={() => void requestClose()} />
        </div>
        <button type="button" className={styles.secondary} onClick={addSection}>Add AI section</button>
        <p className={styles.hint}>{'AI writes <<ai: …>> sections when the note is made. \\<<ai: writes it as plain text.'}</p>
        {countSections(tableText(form.body)) > 0 && <p className={styles.hint} role="status">{'AI can\'t fill a table cell, so <<ai: …>> stays as written there.'}</p>}
        {countSections(form.body) > MAX_SECTIONS && <p className={styles.hint} role="status">Only the first {MAX_SECTIONS} AI sections are filled.</p>}
        <p className={styles.hint}>{'Write {{placeholder}} where an answer goes. {{date}}, {{time}}, {{title}} and {{cursor}} also work.'}</p>
        {fromPlugins.length > 0 && (
          <p className={styles.hint}>From plugins: {fromPlugins.map((p) => `{{${p.name}:…}} (${p.label})`).join(', ')}</p>
        )}
        {unknown.length > 0 && (
          <p className={styles.hint} role="status">
            {unknown.map((k) => `{{${k}}}`).join(', ')} matches no field, so it stays as written.
          </p>
        )}

        <div className={styles.group} role="group" aria-label="Used first in">
          <span className={styles.label}>Used first in</span>
          {WORKSPACE_KINDS.map((k) => (
            <SettingToggle
              key={k}
              label={KIND_LABELS[k]}
              checked={form.workspaceKinds.includes(k)}
              onChange={(on) => set('workspaceKinds', on ? [...form.workspaceKinds, k] : form.workspaceKinds.filter((x) => x !== k))}
            />
          ))}
        </div>

        <button type="button" className={styles.secondary} aria-expanded={preview} onClick={() => setPreview((p) => !p)}>
          {preview ? 'Hide preview' : 'Preview'}
        </button>
        {preview && <Preview form={form} notes={notes} onCancel={() => void requestClose()} />}

        {errors.length > 0 && <ul className={styles.errors} role="alert">{errors.map((m) => <li key={m}>{m}</li>)}</ul>}
      </div>
      <div className={styles.footer}>
        <button type="button" className={styles.secondary} onClick={() => void requestClose()}>Cancel</button>
        <button type="button" className={styles.primary} disabled={saving} onClick={() => void save()}>Save</button>
      </div>
    </div>
  )
}
