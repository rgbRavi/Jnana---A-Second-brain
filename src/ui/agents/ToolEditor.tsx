// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The form for a tool made without code: call a web service, or run a program.

import { glassFloat } from '../../lib/glass/glass'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Sparkles, X } from 'lucide-react'
import {
  getUserTools, resolveProgram, saveUserTool, tryUserTool, validateUserTool,
  type ProgramAction, type RunResult, type ToolField, type UserTool, type UserToolInfo, type WebAction,
} from '../../core/ai/agent/userTools'
import { draftUserTool } from '../../core/ai/agent/draftTool'
import { loadAiConfig } from '../../core/ai/config'
import type { AiConfig } from '../../types'
import { pickFile, pickFolder } from '../../core/apps'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { SettingSelect, SettingSlider, SettingToggle } from '../settings/SettingControls'
import { closeToolEditor, getToolEditor, subscribeToolEditor } from './toolEditorStore'
import styles from './AgentEditor.module.css'
import own from './ToolEditor.module.css'

/** Everything typed, in one object, so a draft can fill it. */
interface Form {
  name: string
  description: string
  kind: 'web' | 'program'
  fields: ToolField[]
  method: WebAction['method']
  url: string
  headers: WebAction['headers']
  body: string
  keyIn: 'none' | 'header' | 'query'
  keyName: string
  keyPrefix: string
  local: boolean
  program: string
  /** one per line */
  args: string
  folder: string
  input: ProgramAction['input']
  timeoutSec: number
  /** a newly typed key: held here until Save, never put in the tool */
  key: string
  removeKey: boolean
}

function toForm(t?: UserTool): Form {
  const a = t?.action
  const web = a?.kind === 'web' ? a : undefined
  const prog = a?.kind === 'program' ? a : undefined
  return {
    name: t?.name ?? '', description: t?.description ?? '', kind: a?.kind ?? 'web', fields: t?.fields ?? [],
    method: web?.method ?? 'GET', url: web?.url ?? '', headers: web?.headers ?? [], body: web?.body ?? '',
    keyIn: web?.auth?.in ?? 'none', keyName: web?.auth?.name ?? '', keyPrefix: web?.auth?.prefix ?? '', local: web?.local ?? false,
    program: prog?.program ?? '', args: prog?.args.join('\n') ?? '', folder: prog?.folder ?? '', input: prog?.input ?? 'json', timeoutSec: prog?.timeoutSec ?? 60,
    key: '', removeKey: false,
  }
}

const toTool = (f: Form, id: string): UserTool => ({
  id, version: 1, name: f.name, description: f.description, fields: f.fields,
  action: f.kind === 'web'
    ? {
        kind: 'web', method: f.method, url: f.url, headers: f.headers, body: f.body, local: f.local,
        ...(f.keyIn !== 'none' && { auth: { in: f.keyIn, name: f.keyName, prefix: f.keyPrefix } }),
      }
    : { kind: 'program', program: f.program, args: f.args.split(/\r?\n/).filter(Boolean), folder: f.folder, input: f.input, timeoutSec: f.timeoutSec },
})

/** What a draft can replace: everything but the typed key. */
const content = ({ key, removeKey, ...rest }: Form) => JSON.stringify(rest)

const blanksIn = (f: Form) => new Set([...`${f.url}\n${f.body}`.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((x) => x[1]))

/** A new blank becomes a field. One that is gone is dropped only if the user never described it. */
function syncFields(f: Form): ToolField[] {
  const used = blanksIn(f)
  const kept = f.fields.filter((x) => used.has(x.name) || x.description || x.type !== 'text')
  const added = [...used].filter((n) => !f.fields.some((x) => x.name === n))
  return [...kept, ...added.map((name): ToolField => ({ name, description: '', type: 'text', required: true }))]
}

const originOf = (url: string) => { try { return new URL(url).origin } catch { return null } }
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Renders the tool form. Mount once near the root (next to the agent editor). */
export function ToolEditorHost() {
  const s = useSyncExternalStore(subscribeToolEditor, getToolEditor, getToolEditor)
  return s ? <ToolEditor key={s.key} tool={s.tool} /> : null
}

function ToolEditor({ tool }: { tool?: UserTool }) {
  const id = useId()
  // Fixed for the life of the form, so a Save after a failed key updates the same tool.
  const [toolId] = useState(() => tool?.id || `mytool:${crypto.randomUUID()}`)
  const [saved, setSaved] = useState<UserToolInfo | undefined>(() => getUserTools().find((t) => t.id === toolId))
  const [form, setForm] = useState<Form>(() => toForm(tool))
  // An imported or copied tool (no id) isn't saved anywhere: measured against the empty form, so closing asks.
  const [baseline, setBaseline] = useState(() => JSON.stringify(toForm(tool?.id ? tool : undefined)))
  const [errors, setErrors] = useState<string[]>([])
  const [programError, setProgramError] = useState('')
  const [saving, setSaving] = useState(false)
  const [tried, setTried] = useState<UserToolInfo | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<RunResult | string | null>(null)
  const run = useRef<AbortController | null>(null)
  const [config, setConfig] = useState<AiConfig | null>(null)
  const [describe, setDescribe] = useState('')
  const [drafting, setDrafting] = useState(false)
  const [draftErrors, setDraftErrors] = useState<string[]>([])
  const [keyRemoved, setKeyRemoved] = useState(false)
  // for the draft, which answers later: the form as it is then, and whether it is still open
  const formRef = useRef(form)
  formRef.current = form
  const open = useRef(true)

  const dirty = JSON.stringify(form) !== baseline
  const set = (patch: Partial<Form>) => setForm((f) => {
    const next = { ...f, ...patch }
    return next.kind === 'web' && ('url' in patch || 'body' in patch) ? { ...next, fields: syncFields(next) } : next
  })
  const setField = (i: number, patch: Partial<ToolField>) =>
    setForm((f) => ({ ...f, fields: f.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) }))
  const setHeader = (i: number, patch: Partial<WebAction['headers'][number]>) =>
    set({ headers: form.headers.map((x, j) => (j === i ? { ...x, ...patch } : x)) })

  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    nameRef.current?.focus()
    open.current = true
    return () => {
      open.current = false
      run.current?.abort() // closing the form stops a running try
      if (prev && document.contains(prev)) prev.focus()
    }
  }, [])

  useEffect(() => {
    let live = true
    loadAiConfig().then((c) => live && setConfig(c)).catch(() => {})
    return () => { live = false }
  }, [])

  const existing = !!saved || !!tool?.id
  // An existing tool is always revised, so the model can't change its kind.
  const revising = existing || content(form) !== content(toForm())
  const draft = async () => {
    if (!config || !describe.trim()) return
    const asked = content(form)
    setDrafting(true)
    setDraftErrors([])
    try {
      const r = await draftUserTool(describe.trim(), config, revising ? toTool(form, toolId) : undefined)
      if (!open.current) return
      if (!r.ok) return setDraftErrors(r.errors)
      if (content(formRef.current) !== asked && !(await showConfirmDialog({ title: 'Replace your changes?', message: 'You changed the form while the draft was being made.', confirmLabel: 'Replace' }))) return
      const next = toForm(r.tool)
      // A key belongs to the site it was typed for, and the model chose this address.
      const now = formRef.current
      const site = next.kind === 'web' ? originOf(next.url) : null
      const moved = !site || site !== originOf(now.url)
      if (moved && now.key) setKeyRemoved(true)
      // `local` switched off meanwhile stays off
      setForm((f) => ({ ...next, key: moved ? '' : f.key, removeKey: f.removeKey, local: next.local && f.local }))
      setErrors([])
      setProgramError(next.kind === 'program' && !next.program ? 'Choose the program to run.' : '')
      setDescribe('')
    } catch (e) {
      if (open.current) setDraftErrors([message(e)])
    } finally {
      setDrafting(false)
    }
  }

  const requestClose = async () => {
    if (saving) return
    if (dirty && !(await showConfirmDialog({ title: 'Discard changes?', message: 'Your changes to this tool will be lost.', confirmLabel: 'Discard', danger: true }))) return
    closeToolEditor()
  }
  useEscapeKey(requestClose)

  const save = async (): Promise<UserToolInfo | null> => {
    const checked = validateUserTool(toTool(form, toolId))
    if (!checked.ok) {
      setErrors(checked.errors)
      return null
    }
    setErrors([])
    setSaving(true)
    const key = form.keyIn === 'none' ? undefined : form.key ? form.key : form.removeKey ? '' : undefined
    try {
      const next = await saveUserTool(checked.tool, key)
      setSaved(next)
      return next
    } catch (e) {
      // The tool itself may have been saved before the key failed.
      setSaved(getUserTools().find((t) => t.id === toolId))
      setErrors([message(e)])
      toast.error(`Couldn't save the tool: ${message(e)}`)
      return null
    } finally {
      setSaving(false)
    }
  }

  const start = async (target: UserToolInfo, input: Record<string, string>) => {
    const controller = new AbortController()
    run.current = controller
    setRunning(true)
    setResult(null)
    try {
      const r = await tryUserTool(target.id, input, controller.signal)
      // a stopped run that ends late must not overwrite what came after
      if (run.current === controller) setResult(r)
    } catch (e) {
      if (run.current === controller) setResult(message(e))
    } finally {
      if (run.current === controller) setRunning(false)
    }
  }
  const stop = () => {
    run.current?.abort()
    run.current = null
    setRunning(false)
    setResult('Stopped.')
  }

  const saveAndTry = async () => {
    const next = await save()
    if (!next) return
    const kept = toForm(next) // without the typed key
    setForm(kept)
    setBaseline(JSON.stringify(kept))
    setTried(next)
    setValues({})
    setResult(null)
    if (!next.fields.length) void start(next, {})
  }

  const chooseProgram = async () => {
    setProgramError('')
    try {
      const path = await pickFile()
      if (!path) return
      const r = await resolveProgram(path)
      set({ program: r.program, args: r.args.join('\n') })
    } catch (e) {
      setProgramError(message(e))
    }
  }
  const chooseFolder = async () => {
    try {
      const folder = await pickFolder()
      if (folder) set({ folder })
    } catch (e) {
      toast.error(message(e))
    }
  }

  const web = form.kind === 'web'
  const used = blanksIn(form)
  const savedWeb = saved?.hasKey && saved.action.kind === 'web' ? saved.action : undefined
  const origin = originOf(form.url)
  const siteChanged = !!savedWeb && !!origin && origin !== originOf(savedWeb.url)
  const keyKept = !!savedWeb && !siteChanged && !form.removeKey

  const input = (label: string, value: string, onChange: (v: string) => void, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input className={styles.input} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} {...more} />
  )
  const remove = (label: string, onClick: () => void) => (
    <button type="button" className={styles.iconButton} title={label} aria-label={label} onClick={onClick}><X size={13} aria-hidden /></button>
  )

  return (
    <div data-fx-overlay className={styles.overlay} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) void requestClose() }}>
      <div ref={glassFloat} className={styles.modal} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <div className={styles.header}>
          <h2 id={`${id}-title`} className={styles.title}>{tool?.id ? 'Edit tool' : 'New tool'}</h2>
        </div>
        <div className={styles.body}>
          <div className={styles.field}>
            <label htmlFor={`${id}-name`} className={styles.label}>Name</label>
            <input ref={nameRef} id={`${id}-name`} className={styles.input} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-desc`} className={styles.label}>What it does</label>
            <textarea id={`${id}-desc`} className={styles.textarea} rows={2} value={form.description} onChange={(e) => set({ description: e.target.value })} />
            <span className={styles.hint}>The agent reads this to decide when to use it.</span>
          </div>
          <div className={styles.describe}>
            <label htmlFor={`${id}-describe`} className={styles.aiLabel}>
              <Sparkles size={13} aria-hidden />
              {revising ? 'What to change' : 'Describe the tool'}
            </label>
            <span className={styles.hint}>AI fills in this form. Nothing is saved until you press Save.</span>
            <textarea
              id={`${id}-describe`}
              className={styles.textarea}
              rows={2}
              value={describe}
              placeholder={revising ? 'e.g. Also let the agent choose the language' : 'e.g. Look up a word in a free dictionary'}
              onChange={(e) => setDescribe(e.target.value)}
            />
            {keyRemoved && <span className={styles.hint} role="status">The key you typed was removed because the site changed.</span>}
            {draftErrors.length > 0 && <ul className={styles.errors} role="alert">{draftErrors.map((m) => <li key={m}>{m}</li>)}</ul>}
            <div className={styles.describeActions}>
              <button
                type="button"
                className={styles.primary}
                disabled={!config?.enabled || drafting || !describe.trim()}
                title={config?.enabled ? 'Fill the form from your description. Nothing is saved.' : 'Turn on AI in Settings → AI to draft a tool.'}
                onClick={() => void draft()}
              >
                {drafting ? (revising ? 'Revising…' : 'Drafting…') : revising ? 'Revise with AI' : 'Draft with AI'}
              </button>
            </div>
          </div>
          <div className={styles.field}>
            <span className={styles.label}>Kind</span>
            <SettingSelect
              ariaLabel="Kind"
              value={form.kind}
              disabled={existing}
              onChange={(v) => set({ kind: v as Form['kind'] })}
              options={[{ value: 'web', label: 'Call a web service' }, { value: 'program', label: 'Run a program' }]}
            />
          </div>

          {web ? (
            <>
              <div className={styles.field}>
                <span className={styles.label}>Method</span>
                <SettingSelect ariaLabel="Method" value={form.method} onChange={(v) => set({ method: v as Form['method'] })} options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m }))} />
              </div>
              <div className={styles.field}>
                <span className={styles.label}>Address</span>
                {input('Address', form.url, (url) => set({ url }), { placeholder: 'https://api.example.com/search?q={query}' })}
                <span className={styles.hint}>Put {'{blanks}'} where the agent fills something in.</span>
              </div>
              <div className={styles.field}>
                <span className={styles.label}>Headers</span>
                {form.headers.map((h, i) => (
                  <div key={i} className={styles.entry}>
                    {input(`Header ${i + 1} name`, h.name, (name) => setHeader(i, { name }), { placeholder: 'Name' })}
                    {input(`Header ${i + 1} value`, h.value, (value) => setHeader(i, { value }), { placeholder: 'Value' })}
                    {remove(`Remove header ${i + 1}`, () => set({ headers: form.headers.filter((_, j) => j !== i) }))}
                  </div>
                ))}
                <button type="button" className={`${styles.textButton} ${own.start}`} onClick={() => set({ headers: [...form.headers, { name: '', value: '' }] })}>Add header</button>
              </div>
              {(form.method !== 'GET' || form.body) && (
                <div className={styles.field}>
                  <span className={styles.label}>Body (JSON)</span>
                  <textarea className={`${styles.textarea} ${own.code}`} aria-label="Body (JSON)" rows={4} value={form.body} placeholder={'{"text": "{query}"}'} onChange={(e) => set({ body: e.target.value })} />
                </div>
              )}
              <div className={styles.field}>
                <span className={styles.label}>Secret key</span>
                <SettingSelect
                  ariaLabel="Secret key"
                  value={form.keyIn}
                  onChange={(v) => set({ keyIn: v as Form['keyIn'] })}
                  options={[{ value: 'none', label: 'None' }, { value: 'header', label: 'In a header' }, { value: 'query', label: 'In the address' }]}
                />
                {form.keyIn !== 'none' && (
                  <>
                    <div className={styles.entry}>
                      {input(form.keyIn === 'header' ? "Header's name" : "Parameter's name", form.keyName, (keyName) => set({ keyName }), { placeholder: form.keyIn === 'header' ? 'Authorization' : 'api_key' })}
                      {input('Text before the key', form.keyPrefix, (keyPrefix) => set({ keyPrefix }), { placeholder: 'Before the key, e.g. Bearer ' })}
                    </div>
                    <div className={styles.entry}>
                      {input('Key', form.key, (key) => { set({ key }); setKeyRemoved(false) }, {
                        type: 'password', autoComplete: 'off',
                        placeholder: keyKept ? 'Saved. Type to replace.' : 'Paste the key',
                      })}
                      {keyKept && remove('Remove key', () => set({ key: '', removeKey: true }))}
                    </div>
                    {siteChanged && <span className={styles.hint} role="status">The key is removed because the site changed.</span>}
                    {form.removeKey && !siteChanged && <span className={styles.hint} role="status">The saved key is removed when you save.</span>}
                  </>
                )}
              </div>
              <SettingToggle checked={form.local} onChange={(local) => set({ local })} label="This address is on my computer or network" />
            </>
          ) : (
            <>
              <span className={own.warning}>This program can do anything you can do on this computer. Only use programs you trust.</span>
              <div className={styles.field}>
                <span className={styles.label}>Program or script</span>
                <div className={styles.entry}>
                  {input('Program or script', form.program, (program) => { set({ program }); setProgramError('') })}
                  <button type="button" className={styles.cancel} aria-label="Choose program" onClick={() => void chooseProgram()}>Choose…</button>
                </div>
                {programError && <span className={own.error} role="alert">{programError}</span>}
              </div>
              <div className={styles.field}>
                <span className={styles.label}>Options, one per line</span>
                <textarea className={`${styles.textarea} ${own.code}`} aria-label="Options, one per line" rows={3} value={form.args} onChange={(e) => set({ args: e.target.value })} />
              </div>
              <div className={styles.field}>
                <span className={styles.label}>Folder it runs in</span>
                <div className={styles.entry}>
                  {input('Folder it runs in', form.folder, (folder) => set({ folder }), { placeholder: "Jnana's own folder" })}
                  <button type="button" className={styles.cancel} aria-label="Choose folder" onClick={() => void chooseFolder()}>Choose…</button>
                </div>
              </div>
              <div className={styles.field}>
                <span className={styles.label}>How the agent's text arrives</span>
                <SettingSelect
                  ariaLabel="How the agent's text arrives"
                  value={form.input}
                  onChange={(v) => set({ input: v as Form['input'] })}
                  options={[
                    { value: 'json', label: 'As JSON' },
                    ...(form.fields.length === 1 || form.input === 'text' ? [{ value: 'text', label: 'As plain text' }] : []),
                  ]}
                />
              </div>
              <div className={styles.field}>
                <span className={styles.label} id={`${id}-time`}>Time limit</span>
                <div className={styles.sliderRow}>
                  <SettingSlider labelledBy={`${id}-time`} min={1} max={300} value={form.timeoutSec} onChange={(timeoutSec) => set({ timeoutSec })} />
                  <span className={styles.sliderValue}>{form.timeoutSec} s</span>
                </div>
              </div>
            </>
          )}

          <div className={styles.field}>
            <span className={styles.label}>What the agent fills in</span>
            {form.fields.length === 0 && <span className={styles.hint}>{web ? 'Add {blanks} to the address or body.' : 'Nothing yet.'}</span>}
            {form.fields.map((f, i) => {
              const called = f.name || `input ${i + 1}`
              return (
              <div key={i} role="group" aria-label={called} className={own.input}>
                <div className={styles.entry}>
                  {web
                    ? <span className={styles.entryName}>{f.name}</span>
                    : input(`Name of input ${i + 1}`, f.name, (name) => setField(i, { name }), { placeholder: 'name' })}
                  <SettingSelect ariaLabel={`Type of ${called}`} value={f.type} onChange={(v) => setField(i, { type: v as ToolField['type'] })} options={[{ value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }]} />
                  <SettingToggle checked={f.required} onChange={(required) => setField(i, { required })} label="Required" />
                  {(!web || !used.has(f.name)) && remove(`Remove ${called}`, () => setForm((s) => ({ ...s, fields: s.fields.filter((_, j) => j !== i) })))}
                </div>
                {input(`Description of ${called}`, f.description, (description) => setField(i, { description }), { placeholder: 'What should the agent put here?' })}
                {web && !used.has(f.name) && <span className={styles.hint}>Not used in the address or body.</span>}
              </div>
              )
            })}
            {!web && (
              <button type="button" className={`${styles.textButton} ${own.start}`} onClick={() => setForm((s) => ({ ...s, fields: [...s.fields, { name: '', description: '', type: 'text', required: true }] }))}>Add input</button>
            )}
          </div>

          {tried && (!dirty || running) && (
            <div className={styles.describe} role="group" aria-label="Try it">
              <span className={styles.label}>Try it</span>
              {tried.fields.map((f) => (
                <label key={f.name} className={styles.field}>
                  <span className={styles.hint}>{f.name}</span>
                  <input
                    className={styles.input}
                    inputMode={f.type === 'number' ? 'decimal' : undefined}
                    value={values[f.name] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  />
                </label>
              ))}
              <div className={styles.describeActions}>
                {running
                  ? <button type="button" className={styles.cancel} onClick={stop}>Stop</button>
                  : <button type="button" className={styles.primary} onClick={() => void start(tried, values)}>Run</button>}
              </div>
              <div aria-live="polite">
                {running && <span className={styles.hint}>Running…</span>}
                {typeof result === 'string' && <span className={own.error}>{result}</span>}
                {result && typeof result !== 'string' && (
                  <>
                    <span className={result.ok ? styles.label : own.error}>{result.status}</span>
                    <pre className={own.result}>{result.text}</pre>
                    {result.cut && <span className={styles.hint}>Cut: the reply was too long.</span>}
                  </>
                )}
              </div>
            </div>
          )}

          {errors.length > 0 && <ul className={styles.errors} role="alert">{errors.map((m) => <li key={m}>{m}</li>)}</ul>}
        </div>
        <div className={styles.footer}>
          <div className={styles.footerLeft}>
            <button type="button" className={styles.cancel} disabled={saving || running || drafting} onClick={() => void saveAndTry()}>Save and try</button>
          </div>
          <button type="button" className={styles.cancel} disabled={saving} onClick={() => void requestClose()}>Cancel</button>
          <button type="button" className={styles.primary} disabled={saving || drafting} onClick={() => void save().then((ok) => ok && closeToolEditor())}>Save</button>
        </div>
      </div>
    </div>
  )
}
