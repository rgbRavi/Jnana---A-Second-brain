// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassFloat } from '../../lib/glass/glass'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronRight, Lock, Sparkles, X } from 'lucide-react'
import { agentToolCatalogue, findTool, limitsFor, type CatalogueEntry } from '../../core/ai/agent/toolRegistry'
import { findLimit, limitValue, listLimits } from '../../core/ai/agent/limits'
import { validateAgentDefinition } from '../../core/ai/agent/agentDefinition'
import { findOutput, listOutputs, outputForTool } from '../../core/ai/agent/outputRegistry'
import { draftAgent } from '../../core/ai/agent/draftAgent'
import { listContexts } from '../../core/ai/agent/contextRegistry'
import '../../core/ai/agent/builtinContext'
import { listTriggers } from '../../core/ai/agent/triggerRegistry'
import { listEditorSections, sectionValues, type EditorSection } from '../../core/ai/agent/editorSections'
import { getAgents, saveUserAgent } from '../../core/ai/agent/agentStore'
import { getTemplates, subscribeTemplates } from '../../core/templates/templateStore'
import { permissionFingerprint, permissionRows, RUN_WITHOUT_ASKING, setPermissionRows, type PermissionRow } from '../../core/ai/agent/agentPermissions'
import { listPermissions } from '../../core/ai/agent/permissions'
import { pickApp, pickFolder } from '../../core/apps'
import type { AgentDefinition } from '../../core/ai/agent/agents'
import { loadAiConfig } from '../../core/ai/config'
import type { AiConfig } from '../../types'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { showConfirmDialog, showPromptDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { SettingSelect, SettingSlider, SettingToggle } from '../settings/SettingControls'
import { FieldRow } from '../settings/PluginFieldRow'
import { AGENT_ICON_NAMES } from './agentIcon'
import { deleteAgent, exportAgent } from './agentActions'
import { closeAgentEditor, getAgentEditor, subscribeAgentEditor } from './agentEditorStore'
import styles from './AgentEditor.module.css'

interface Form {
  name: string
  icon: string
  description: string
  instructions: string
  tools: string[]
  outputs: string[]
  /** keyed by limit part id */
  limits: Record<string, number>
  context: string[]
  triggers: string[]
  /** plugins' editor sections, keyed by plugin id; only fields the user changed are added */
  extras: AgentDefinition['extras']
  /** template id; '' = none */
  template: string
}

const toForm = (d?: AgentDefinition): Form => ({
  name: d?.name ?? '',
  icon: d?.icon ?? 'Bot',
  description: d?.description ?? '',
  instructions: d?.instructions ?? '',
  tools: d?.tools ?? agentToolCatalogue().filter((t) => t.core && t.available && !outputForTool(t.key)).map((t) => t.key),
  outputs: d?.outputs ?? [],
  // Every registered limit gets its (clamped) value; a plugin that is off keeps what was saved.
  limits: { ...(d?.limits as Record<string, number>), ...Object.fromEntries(listLimits().map((l) => [l.id, limitValue(d?.limits, l.id)])) },
  context: d?.context ?? [],
  triggers: d?.triggers ?? [],
  extras: d?.extras,
  template: d?.template ?? '',
})

type Choice = 'ask' | 'allow'
interface Entry { target: string; label: string; decision: Choice }
/** One permission as edited: any target asks, any target is allowed, or only the named entries.
 *  Named entries apply in 'ask' and 'list' (each its own Ask/Allow); under 'allow' they're redundant. */
interface PermState { mode: 'ask' | 'allow' | 'list'; entries: Entry[]; fp: string }
type PermForm = Record<string, PermState>

const permsOf = (d: AgentDefinition | undefined, fpOf: (id: string) => string): PermForm =>
  Object.fromEntries(listPermissions().map((p) => {
    const fp = d?.id ? permissionFingerprint(d, p.id) : ''
    const live = d?.id ? permissionRows(d.id, p.id).filter((r) => r.fingerprint === fp) : []
    const all = live.find((r) => r.target === '*')?.decision
    const entries = live.filter((r) => r.target !== '*').map((r) => ({ target: r.target, label: r.label, decision: r.decision === 'allow' ? 'allow' as const : 'ask' as const }))
    // The mode lives only in the `*` row; entries (e.g. from an Always click) never change it.
    const mode = all === 'refuse' ? 'list' : all === 'allow' ? 'allow' : 'ask'
    return [p.id, { mode, entries, fp: fpOf(p.id) }]
  }))

const rowsOf = (s: PermState, fingerprint: string): PermissionRow[] => {
  const any = (decision: PermissionRow['decision']): PermissionRow => ({ target: '*', label: '', decision, fingerprint })
  const entries = s.entries.map((e) => ({ ...e, fingerprint }))
  return s.mode === 'allow' ? [any('allow')] : s.mode === 'list' ? [any('refuse'), ...entries] : entries
}

const fileName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** By id, not by name: a plugin can call itself anything. */
const pluginBadge = (id: string, source?: string) => !id.startsWith('jnana.') && source && <span className={styles.badge}>{source}</span>
const lockFor = (tool: string) => !!findTool(tool)?.permissions?.length && (
  <span className={styles.lock} role="img" title="Needs a permission" aria-label="Needs a permission"><Lock size={11} aria-hidden /></span>
)
const missingHint = (outputId: string) => (outputId === 'jnana.quiz' ? 'Turn on the Quiz plugin to use this.' : 'Not available right now.')

const coreKeys = () => new Set(agentToolCatalogue().filter((t) => t.core).map((t) => t.key))

const hasOutput = (f: Form, id: string) => f.outputs.includes(id)

/** Saved limits of plugins that are off: not shown, and saved as they are. */
const unknownLimits = (limits: Record<string, number>) =>
  Object.fromEntries(Object.entries(limits).filter(([k]) => k.includes('.') && !findLimit(k)))

const limitsOf = (f: Form) => ({
  ...unknownLimits(f.limits),
  ...Object.fromEntries(limitsFor(f).map((l) => [l.id, limitValue(f.limits, l.id)])),
}) as AgentDefinition['limits']

/** Limits a draft doesn't know about: plugins' and the daily number of automatic starts. */
const addedLimits = (limits: object) =>
  Object.fromEntries(Object.entries(limits).filter(([k]) => k.includes('.') || k === 'maxAutoStarts'))

/** By the whole plugin id: `com.acme` doesn't own `com.acme.tools.x`. */
const usesPlugin = (f: Form, pluginId: string) =>
  [...f.tools.map((k) => findTool(k)?.id ?? k), ...f.outputs, ...f.context, ...f.triggers]
    .some((id) => id.slice(0, id.lastIndexOf('.')) === pluginId && id.includes('.'))

/** A closed section of on/off parts (what to read first, when to start). A chosen id nobody has
 *  registered stays on as "Not available" until it is switched off. */
function PartSection({ title, none, parts, chosen, onChange, hint }: {
  title: string
  /** the summary when nothing is on */
  none: string
  parts: { id: string; label: string; summary: string; source?: string }[]
  chosen: string[]
  onChange: (next: string[]) => void
  hint?: string
}) {
  // Rows are built only while open: their names must not compete with the tool switches.
  const [open, setOpen] = useState(false)
  if (!parts.length && !chosen.length) return null
  const full = chosen.length >= 5
  const note = [full && 'You can pick up to 5.', hint].filter(Boolean).join(' ')
  const unknown = chosen.filter((c) => !parts.some((p) => p.id === c))
  const toggle = (partId: string, on: boolean) => onChange(on ? [...chosen, partId] : chosen.filter((c) => c !== partId))
  return (
    <details className={styles.section} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className={styles.summary}>
        <ChevronRight size={13} className={styles.chev} aria-hidden />
        {title}<span className={styles.summaryNote}>{chosen.length ? `${chosen.length} on` : none}</span>
      </summary>
      {open && (
        <div className={styles.tools}>
          {parts.map((p) => {
            const on = chosen.includes(p.id)
            return (
              <div key={p.id} className={styles.tool}>
                <SettingToggle checked={on} disabled={!on && full} onChange={(v) => toggle(p.id, v)} label={<>{p.label}{pluginBadge(p.id, p.source)}</>} />
                <span className={styles.toolDesc}>{p.summary}</span>
              </div>
            )
          })}
          {unknown.map((partId) => (
            <div key={partId} className={styles.tool}>
              <SettingToggle checked onChange={() => toggle(partId, false)} label={<>{partId}<span className={styles.badge}>Not available</span></>} />
            </div>
          ))}
          {note && <span className={styles.hint}>{note}</span>}
        </div>
      )}
    </details>
  )
}

/** Renders the agent editor modal. Mount once near the root (next to DialogHost). */
export function AgentEditorHost() {
  const s = useSyncExternalStore(subscribeAgentEditor, getAgentEditor, getAgentEditor)
  return s ? <AgentEditor key={s.key} def={s.def} /> : null
}

function AgentEditor({ def }: { def?: AgentDefinition }) {
  const initial = useRef(JSON.stringify(toForm(def))).current
  const [form, setForm] = useState<Form>(() => toForm(def))
  // Open from the start when the agent already uses a tool that lives under More tools.
  const [moreOpen, setMoreOpen] = useState(() => form.tools.some((k) => !coreKeys().has(k)))
  const [outputsOpen, setOutputsOpen] = useState(() => !def?.id)
  const [errors, setErrors] = useState<string[]>([])
  const [describe, setDescribe] = useState('')
  const [draftErrors, setDraftErrors] = useState<string[]>([])
  const [drafting, setDrafting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [config, setConfig] = useState<AiConfig | null>(null)
  const id = useId()
  // Permission edits live here and are written on Save only (rows are tied to the saved definition).
  // An answer belongs to what it covered when it was given (`fp`): once tools or limits change what
  // the permission covers, it reads as the default again and must be re-approved.
  const fpFor = (f: Form, id: string) => permissionFingerprint({ ...def, tools: f.tools, limits: limitsOf(f), context: f.context, triggers: f.triggers, extras: f.extras } as AgentDefinition, id)
  const [initialPerms] = useState(() => JSON.stringify(permsOf(def, (id) => fpFor(form, id))))
  const [perms, setPerms] = useState<PermForm>(() => permsOf(def, (id) => fpFor(form, id)))
  const eff = (id: string): PermState => {
    // A plugin permission can register while the editor is open: read its stored answer then.
    const cur = perms[id] ?? permsOf(def, (x) => fpFor(form, x))[id]
    return cur.fp === fpFor(form, id) ? cur : { mode: 'ask', entries: [], fp: fpFor(form, id) }
  }
  const granted = eff(RUN_WITHOUT_ASKING).mode === 'allow'
  const setPerm = (id: string, next: Partial<PermState>) => setPerms((p) => ({ ...p, [id]: { ...eff(id), ...next, fp: fpFor(form, id) } }))
  const addEntry = (id: string, e: Omit<Entry, 'decision'>) => {
    const cur = eff(id).entries
    if (cur.some((x) => x.target.toLowerCase() === e.target.toLowerCase())) return
    setPerm(id, { entries: [...cur, { ...e, decision: 'allow' }] })
  }
  // By id, not target label: a plugin may call its own target 'app' or 'folder'.
  const add = async (id: string, what: string) => {
    try {
      if (id === 'jnana.openApp') {
        const a = await pickApp()
        if (a) addEntry(id, { target: a.path, label: a.name })
      } else if (id === 'jnana.openPath' || id === 'jnana.saveFile') {
        const f = await pickFolder()
        if (f) addEntry(id, { target: f, label: fileName(f) })
      } else {
        const v = (await showPromptDialog({ title: `Add ${what}` }))?.trim()
        // `*` is how the any-target answer is stored.
        if (v === '*') toast.error(`"*" can't be listed. Choose "Any ${what} — always allow" instead.`)
        else if (v) addEntry(id, { target: v, label: v })
      }
    } catch (e) {
      toast.error(errText(e))
    }
  }
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))

  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    nameRef.current?.focus()
    return () => { if (prev && document.contains(prev)) prev.focus() }
  }, [])

  useEffect(() => {
    let live = true
    loadAiConfig().then((c) => live && setConfig(c)).catch(() => {})
    return () => { live = false }
  }, [])

  const requestClose = async () => {
    if (JSON.stringify(form) !== initial || JSON.stringify(perms) !== initialPerms) {
      const discard = await showConfirmDialog({ title: 'Discard changes?', message: 'Your changes to this agent will be lost.', confirmLabel: 'Discard', danger: true })
      if (!discard) return
    }
    closeAgentEditor()
  }
  useEscapeKey(requestClose)

  // Once there are instructions (editing, or after a first draft), the AI revises them rather than starting over.
  const revising = form.instructions.trim() !== ''
  const draft = async () => {
    if (!config || !describe.trim()) return
    setDrafting(true)
    setDraftErrors([])
    try {
      const current = revising
        ? { name: form.name, icon: form.icon, description: form.description, instructions: form.instructions, tools: form.tools, outputs: form.outputs, limits: limitsOf(form) }
        : undefined
      const r = await draftAgent(describe.trim(), config, current)
      if (r.ok) {
        const next = toForm(r.def)
        // The user's own parts stay.
        setForm((f) => ({
          ...next,
          limits: { ...next.limits, ...addedLimits(f.limits) },
          context: f.context,
          triggers: f.triggers,
          extras: f.extras,
          template: f.template,
        }))
        if (r.def.tools.some((k) => !coreKeys().has(k))) setMoreOpen(true)
        setDescribe('')
      }
      else setDraftErrors(r.errors)
    } catch (e) {
      setDraftErrors([e instanceof Error ? e.message : String(e)])
    } finally {
      setDrafting(false)
    }
  }

  // Run without asking always; then a block per permission the chosen tools need.
  const needed = new Set(form.tools.flatMap((k) => findTool(k)?.permissions?.map((p) => p.id) ?? []))
  const blocks = listPermissions().filter((p) => p.id !== RUN_WITHOUT_ASKING && needed.has(p.id))
  const shownPerms = [RUN_WITHOUT_ASKING, ...blocks.map((p) => p.id)]

  const save = async () => {
    const r = validateAgentDefinition({
      ...def,
      name: form.name,
      icon: form.icon,
      description: form.description,
      instructions: form.instructions,
      tools: form.tools,
      outputs: form.outputs,
      limits: limitsOf(form),
      context: form.context,
      triggers: form.triggers,
      extras: form.extras,
      template: form.template,
    })
    if (!r.ok) return setErrors(r.errors)
    setErrors([])
    setSaving(true)
    try {
      const saved = await saveUserAgent(r.def)
      for (const id of shownPerms) await setPermissionRows(saved.id, id, rowsOf(eff(id), permissionFingerprint(saved, id)))
      closeAgentEditor()
    } catch (e) {
      toast.error(`Couldn't save the agent: ${e instanceof Error ? e.message : String(e)}`)
      setSaving(false)
    }
  }

  const catalogue = agentToolCatalogue().filter((t) => !outputForTool(t.key))
  const known = new Set(catalogue.map((t) => t.key))
  const unknown = form.tools.filter((t) => !known.has(t))
  const coreTools = catalogue.filter((t) => t.core)
  const moreTools = catalogue.filter((t) => !t.core)
  const renderTool = (t: CatalogueEntry) => {
    const checked = form.tools.includes(t.key)
    return (
      <div key={t.key} className={styles.tool} title={t.available ? undefined : findTool(t.key)?.unavailableHint}>
        <SettingToggle
          checked={checked}
          disabled={!t.available && !checked}
          onChange={(v) => toggleTool(t.key, v)}
          label={<>{t.label}{lockFor(t.key)}{pluginBadge(findTool(t.key)?.id ?? t.key, t.source)}{t.writes && <span className={styles.badge}>writes</span>}</>}
        />
        <span className={styles.toolDesc}>{t.summary}</span>
      </div>
    )
  }
  const toggleOutput = (o: { id: string; tool: string }, on: boolean) => setForm((f) => ({
    ...f,
    outputs: on ? [...new Set([...f.outputs, o.id])] : f.outputs.filter((x) => x !== o.id),
    tools: on ? [...new Set([...f.tools, o.tool])] : f.tools.filter((t) => t !== o.tool),
  }))
  // Ids whose plugin is off: shown so they can be seen and switched off, otherwise saved as they are.
  const unknownOutputs = form.outputs.filter((o) => !findOutput(o))
  const outputLabels = [...listOutputs().filter((o) => hasOutput(form, o.id)).map((o) => o.label), ...unknownOutputs]
  const toggleTool = (name: string, on: boolean) =>
    set('tools', on ? [...form.tools, name] : form.tools.filter((t) => t !== name))
  const templates = useSyncExternalStore(subscribeTemplates, getTemplates)
  const templateOptions = [
    { value: '', label: 'No template' },
    ...[...templates].sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ value: t.id, label: t.name })),
    // Kept on save: it may just not be loaded here.
    ...(form.template && !templates.some((t) => t.id === form.template) ? [{ value: form.template, label: 'Not available' }] : []),
  ]
  const aiOff = !config?.enabled
  const limits = limitsFor(form)
  const limitSummary = limits.map((l) => l.format(limitValue(form.limits, l.id))).join(' · ')
  const setExtra = (s: EditorSection, key: string, value: unknown) =>
    setForm((f) => ({ ...f, extras: { ...f.extras, [s.pluginId]: { ...f.extras?.[s.pluginId], [key]: value as string | number | boolean } } }))

  return (
    <div data-fx-overlay className={styles.overlay} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) void requestClose() }}>
      <div ref={glassFloat} className={styles.modal} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <div className={styles.header}>
          <h2 id={`${id}-title`} className={styles.title}>{def?.id ? 'Edit agent' : 'New agent'}</h2>
        </div>
        <div className={styles.body}>
          <div className={styles.field}>
            <label htmlFor={`${id}-name`} className={styles.label}>Name</label>
            <input ref={nameRef} id={`${id}-name`} className={styles.input} value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className={styles.field}>
            <span className={styles.label}>Icon</span>
            <SettingSelect ariaLabel="Icon" value={form.icon} onChange={(v) => set('icon', v)} options={AGENT_ICON_NAMES.map((n) => ({ value: n, label: n }))} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-desc`} className={styles.label}>Description</label>
            <input id={`${id}-desc`} className={styles.input} value={form.description} onChange={(e) => set('description', e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-instr`} className={styles.label}>Instructions</label>
            <textarea id={`${id}-instr`} className={styles.textarea} rows={6} value={form.instructions} onChange={(e) => set('instructions', e.target.value)} />
          </div>
          <div className={styles.describe}>
            <label htmlFor={`${id}-describe`} className={styles.aiLabel}>
              <Sparkles size={13} aria-hidden />
              {revising ? 'Revise with AI' : 'Draft with AI'}
            </label>
            <span className={styles.hint}>{revising
                ? 'Say what to change and AI edits this agent, keeping the rest. Nothing is saved until you press Save.'
                : 'Describe the agent you want and AI fills in this form. Nothing is saved until you press Save.'}</span>
            <textarea
              id={`${id}-describe`}
              className={styles.textarea}
              value={describe}
              placeholder={revising ? 'e.g. Also end each note with a list of its sources' : 'e.g. An agent that builds a glossary from my biology notes'}
              onChange={(e) => setDescribe(e.target.value)}
            />
            {draftErrors.length > 0 && <ul className={styles.errors}>{draftErrors.map((m) => <li key={m}>{m}</li>)}</ul>}
            <div className={styles.describeActions}>
              <button
                type="button"
                className={styles.primary}
                disabled={aiOff || drafting || !describe.trim()}
                title={aiOff ? 'Turn on AI in Settings → AI to draft an agent.' : revising ? 'Edit the form as described. Nothing is saved.' : 'Fill the form from your description. Nothing is saved.'}
                onClick={draft}
              >
                {drafting ? (revising ? 'Revising…' : 'Drafting…') : revising ? 'Revise' : 'Draft'}
              </button>
            </div>
          </div>

          <details className={styles.section} open={outputsOpen} onToggle={(e) => setOutputsOpen(e.currentTarget.open)}>
            <summary className={styles.summary}>
              <ChevronRight size={13} className={styles.chev} aria-hidden />
              What it can make<span className={styles.summaryNote}>{outputLabels.join(', ') || 'Answer only'}</span>
            </summary>
            <div className={styles.tools}>
              {listOutputs().map((o) => {
                const on = hasOutput(form, o.id)
                const missing = !findTool(o.tool)
                return (
                  <div key={o.id} className={styles.tool}>
                    <SettingToggle checked={on} disabled={missing && !on} onChange={(v) => toggleOutput(o, v)} label={<>{o.label}{lockFor(o.tool)}{pluginBadge(o.id, o.source)}</>} />
                    <span className={styles.toolDesc}>{o.summary}</span>
                    {missing && <span className={styles.toolDesc}>{missingHint(o.id)}</span>}
                    {o.id === 'jnana.note' && on && (
                      <div className={styles.field}>
                        <span className={styles.label}>Write notes with</span>
                        <SettingSelect ariaLabel="Write notes with" value={form.template} onChange={(v) => set('template', v)} options={templateOptions} />
                      </div>
                    )}
                  </div>
                )
              })}
              {unknownOutputs.map((outputId) => (
                <div key={outputId} className={styles.tool}>
                  <SettingToggle
                    checked
                    onChange={() => set('outputs', form.outputs.filter((x) => x !== outputId))}
                    label={<>{outputId}<span className={styles.badge}>Not available</span></>}
                  />
                  <span className={styles.toolDesc}>{missingHint(outputId)}</span>
                </div>
              ))}
              <span className={styles.hint}>It can always answer in the chat.</span>
            </div>
          </details>
          <details className={styles.section} open={!def?.id}>
            <summary className={styles.summary}>
              <ChevronRight size={13} className={styles.chev} aria-hidden />
              Tools<span className={styles.summaryNote}>{form.tools.filter((k) => !outputForTool(k)).length} on</span>
            </summary>
              <div className={styles.tools}>
                <div className={styles.toolActions}>
                  <button type="button" className={styles.textButton} onClick={() => set('tools', [...new Set([...form.tools.filter((k) => outputForTool(k)), ...catalogue.filter((t) => t.available || form.tools.includes(t.key)).map((t) => t.key), ...unknown])])}>Select all</button>
                  <button type="button" className={styles.textButton} onClick={() => set('tools', form.tools.filter((k) => outputForTool(k)))}>Deselect all</button>
                </div>
                {coreTools.map(renderTool)}
                <details className={styles.section} open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
                  <summary className={styles.summary}>
                    <ChevronRight size={13} className={styles.chev} aria-hidden />
                    More tools ({moreTools.length})
                  </summary>
                  <div className={styles.tools}>
                    {moreTools.map(renderTool)}
                    {unknown.map((name) => (
                      <div key={name} className={styles.tool}>
                        <SettingToggle
                          checked
                          onChange={() => toggleTool(name, false)}
                          label={<>{name.startsWith('mytool:') ? 'A tool that was deleted' : name}<span className={styles.badge}>Not available</span></>}
                        />
                      </div>
                    ))}
                  </div>
                </details>
                {config?.chatProvider === 'ollama' && form.tools.filter((k) => !outputForTool(k)).length > 6 && (
                  <span className={styles.hint}>Local models work best with a few tools.</span>
                )}
              </div>
          </details>

          <PartSection title="What it reads first" none="Nothing extra" parts={listContexts()} chosen={form.context} onChange={(v) => set('context', v)} />
          <PartSection
            title="When it starts"
            none="Only when you start it"
            parts={listTriggers()}
            chosen={form.triggers}
            onChange={(v) => set('triggers', v)}
            hint={'It asks you first unless "Run without asking" is set to Always allow.'}
          />
          {listEditorSections().filter((s) => usesPlugin(form, s.pluginId)).map((s) => {
            const values = sectionValues(s, form.extras)
            return (
              <details key={s.pluginId} className={styles.section}>
                <summary className={styles.summary}>
                  <ChevronRight size={13} className={styles.chev} aria-hidden />
                  {s.title}<span className={styles.badge}>{s.source}</span>
                </summary>
                <div className={styles.sectionBody}>
                  {s.fields.map((field) => (
                    <FieldRow key={field.key} field={field} value={values[field.key]} maxLength={2000} onChange={(v) => setExtra(s, field.key, v)} />
                  ))}
                </div>
              </details>
            )
          })}

          <details className={styles.section}>
            <summary className={styles.summary}>
              <ChevronRight size={13} className={styles.chev} aria-hidden />
              Limits<span className={styles.summaryNote}>{limitSummary}</span>
            </summary>
            <div className={styles.sectionBody}>
              {limits.map((l) => {
                const value = limitValue(form.limits, l.id)
                return (
                  <div key={l.id} className={styles.field}>
                    <span className={styles.label} id={`${id}-${l.id}`}>{l.label}</span>
                    <div className={styles.sliderRow}>
                      <SettingSlider labelledBy={`${id}-${l.id}`} min={l.min} max={l.max} value={value} onChange={(v) => set('limits', { ...form.limits, [l.id]: v })} />
                      <span className={styles.sliderValue}>{l.id === 'maxFileMB' ? `${value} MB` : value}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          </details>

          <details className={styles.section}>
            <summary className={styles.summary}>
              <ChevronRight size={13} className={styles.chev} aria-hidden />
              Permissions<span className={styles.summaryNote}>{granted ? 'Runs without asking' : 'Asks before each run'}{blocks.length > 0 && ` · ${blocks.length} more`}</span>
            </summary>
            <div className={styles.sectionBody}>
              <div className={styles.field}>
                <span className={styles.label}>Run without asking</span>
                <SettingSelect
                  ariaLabel="Run without asking"
                  value={eff(RUN_WITHOUT_ASKING).mode}
                  onChange={(v) => setPerm(RUN_WITHOUT_ASKING, { mode: v as Choice })}
                  options={[{ value: 'ask', label: 'Ask before each run' }, { value: 'allow', label: 'Always allow' }]}
                />
                <span className={styles.hint}>Skips the confirm step before a run. Changing its tools, limits, settings, what it reads or when it starts turns this off.</span>
              </div>
              {blocks.map((p) => {
                const st = eff(p.id)
                const what = p.targetLabel ?? 'item'
                const others = getAgents().filter((a) => a.id !== def?.id && !st.entries.some((e) => e.target === a.id))
                return (
                  <div key={p.id} className={styles.field}>
                    <span className={styles.label}>{p.label}{pluginBadge(p.id, p.source)}</span>
                    <SettingSelect
                      ariaLabel={p.source ? `${p.label} (${p.source} plugin)` : p.label}
                      value={st.mode}
                      onChange={(v) => setPerm(p.id, { mode: v as PermState['mode'] })}
                      options={p.scoped
                        ? [
                            { value: 'ask', label: `Any ${what} — ask each time` },
                            { value: 'allow', label: `Any ${what} — always allow` },
                            { value: 'list', label: 'Only the ones listed' },
                          ]
                        : [{ value: 'ask', label: 'Ask each time' }, { value: 'allow', label: 'Always allow' }]}
                    />
                    {p.scoped && st.mode !== 'allow' && (
                      <div className={styles.entries}>
                        {st.entries.map((e) => (
                          <div key={e.target} className={styles.entry}>
                            <span className={styles.entryName} title={e.target}>{e.label}</span>
                            <SettingSelect
                              ariaLabel={`${e.label} decision`}
                              value={e.decision}
                              onChange={(v) => setPerm(p.id, { entries: st.entries.map((x) => (x === e ? { ...x, decision: v as Choice } : x)) })}
                              options={[{ value: 'ask', label: 'Ask' }, { value: 'allow', label: 'Allow' }]}
                            />
                            <button
                              type="button"
                              className={styles.iconButton}
                              title="Remove"
                              aria-label="Remove"
                              onClick={() => setPerm(p.id, { entries: st.entries.filter((x) => x !== e) })}
                            ><X size={13} aria-hidden /></button>
                          </div>
                        ))}
                        {p.id === 'jnana.startAgent' ? (
                          <SettingSelect
                            ariaLabel="Add agent"
                            value=""
                            onChange={(v) => { const a = others.find((x) => x.id === v); if (a) addEntry(p.id, { target: a.id, label: a.name }) }}
                            options={[{ value: '', label: 'Add agent…' }, ...others.map((a) => ({ value: a.id, label: a.name }))]}
                          />
                        ) : (
                          <button type="button" className={styles.textButton} onClick={() => void add(p.id, what)}>Add {what}…</button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </details>

          {errors.length > 0 && <ul className={styles.errors}>{errors.map((m) => <li key={m}>{m}</li>)}</ul>}
        </div>
        <div className={styles.footer}>
          {def?.id && (
            <div className={styles.footerLeft}>
              <button type="button" className={styles.cancel} onClick={() => void exportAgent(def)} title="Save this agent as a file (as last saved)">Export</button>
              <button type="button" className={`${styles.cancel} ${styles.danger}`} onClick={() => void deleteAgent(def).then((gone) => gone && closeAgentEditor())}>Delete</button>
            </div>
          )}
          <button type="button" className={styles.cancel} onClick={() => void requestClose()}>Cancel</button>
          <button type="button" className={styles.primary} disabled={saving} onClick={save}>Save</button>
        </div>
      </div>
    </div>
  )
}
