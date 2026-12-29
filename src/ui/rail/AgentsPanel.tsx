// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Right-rail "Agents" panel: manage agents and form-made tools, and reopen the chats that ran an agent.

import { glassControl } from '../../lib/glass/glass'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { ArrowUpDown, ChevronDown, ChevronRight, Pin, Wrench } from 'lucide-react'
import { useAgents } from '../../hooks/useAgents'
import { useAgentRuns } from '../../hooks/useAgentRuns'
import { useActiveVaultId } from '../../hooks/useVaults'
import { useUserTools } from '../../hooks/useUserTools'
import { parseUserToolFile, type UserTool, type UserToolInfo } from '../../core/ai/agent/userTools'
import { agentTimes, duplicateAgent, isGranted, saveUserAgent, setGranted } from '../../core/ai/agent/agentStore'
import { alsoSends, partName } from '../../core/ai/agent/contextRegistry'
import '../../core/ai/agent/builtinContext'
import { limitValue } from '../../core/ai/agent/limits'
import { findTrigger } from '../../core/ai/agent/triggerRegistry'
import { parseAgentFile } from '../../core/ai/agent/agentDefinition'
import type { AgentDefinition, AgentRun } from '../../core/ai/agent/agents'
import { listConversations } from '../../core/chat'
import { listStagedItems, listStagedNotes } from '../../core/agentRuns'
import type { ConversationMeta } from '../../types'
import { showConfirmDialog } from '../../lib/dialog'
import { eventBus } from '../../lib/eventBus'
import { pluginRegistry } from '../../lib/pluginRegistry'
import { toast } from '../../lib/toast'
import { ContextMenu, type MenuItem } from '../ContextMenu'
import { agentIcon } from '../agents/agentIcon'
import { openAgentEditor } from '../agents/agentEditorStore'
import { openToolEditor } from '../agents/toolEditorStore'
import { deleteTool, exportAgent, exportTool } from '../agents/agentActions'
import styles from './AgentsPanel.module.css'

const keepFocus = (e: MouseEvent) => e.preventDefault()

const STATUS: Partial<Record<AgentRun['status'], string>> = {
  running: 'Running',
  queued: 'Queued',
  waiting: 'Waiting for your OK',
  interrupted: 'Interrupted',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

const attempt = async (fn: () => Promise<unknown>, what: string) => {
  try {
    await fn()
  } catch {
    toast.error(`Couldn't ${what}. Please try again.`)
  }
}

/** These agents have no editor to see it in: allowing one also lets its triggers start it and its context go along. */
async function toggleGrant(def: AgentDefinition): Promise<void> {
  const on = !isGranted(def)
  if (on && (def.triggers?.length || def.context?.length)) {
    const n = limitValue(def.limits, 'maxAutoStarts')
    const starts = (def.triggers ?? []).map((id) => partName(id, findTrigger(id))).join(', ')
    const message = [
      starts && `It will start by itself when: ${starts}, up to ${n} ${n === 1 ? 'time' : 'times'} a day.`,
      alsoSends(def.context, { lead: 'Each run also sends' }),
    ].filter(Boolean).join(' ')
    if (!(await showConfirmDialog({ title: `Let ${def.name} run without asking?`, message, confirmLabel: 'Allow' }))) return
  }
  await setGranted(def, on)
}

// Built-in and plugin agents have no editor, so their menu keeps Export and the grant; a user agent's live in its editor.
function menuFor(def: AgentDefinition, pin: MenuItem): MenuItem[] {
  const dup = () => void attempt(() => duplicateAgent(def.id), 'duplicate the agent')
  if (def.source === 'user') return [pin, { label: 'Edit', onClick: () => openAgentEditor(def) }, { label: 'Duplicate', onClick: dup }]
  return [
    pin,
    { label: 'Duplicate to edit', onClick: dup },
    { label: 'Export', onClick: () => void exportAgent(def) },
    {
      label: 'Allow to run without asking',
      checked: isGranted(def),
      onClick: () => void attempt(() => toggleGrant(def), 'change the setting'),
    },
  ]
}

/** A new tool filled from this one: no id, so no key and no confirmation either. */
const copyOf = ({ description, fields, action, name }: UserTool): UserTool =>
  ({ id: '', version: 1, name: `${[...name].slice(0, 35).join('')} copy`, description, fields, action })

const toolMenu = (tool: UserToolInfo, usedBy: string[]): MenuItem[] => [
  { label: 'Edit', onClick: () => openToolEditor(tool) },
  { label: 'Duplicate', onClick: () => openToolEditor(copyOf(tool)) },
  { label: 'Export', onClick: () => void exportTool(tool) },
  { label: 'Delete', danger: true, onClick: () => void deleteTool(tool, usedBy) },
]

const needs = (t: UserToolInfo) =>
  !t.confirmed ? 'Needs saving' : t.action.kind === 'web' && t.action.auth && !t.hasKey ? 'Needs a key' : ''

/**
 * Drag an agent row onto the composer (any `[data-agent-drop]`) to mention it there.
 * Pointer events, not HTML5 drag: Tauri's native file drop swallows HTML5 drop events on Windows.
 */
function useAgentDrag() {
  const [ghost, setGhost] = useState<{ x: number; y: number; def: AgentDefinition } | null>(null)
  const dragged = useRef(false)
  const start = (e: PointerEvent<HTMLElement>, def: AgentDefinition) => {
    if (e.button !== 0) return
    const x0 = e.clientX
    const y0 = e.clientY
    let over: Element | null = null
    dragged.current = false
    const target = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('[data-agent-drop]') ?? null
    const move = (ev: globalThis.PointerEvent) => {
      if (!dragged.current && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return
      dragged.current = true
      setGhost({ x: ev.clientX, y: ev.clientY, def })
      const t = target(ev.clientX, ev.clientY)
      if (t !== over) {
        over?.removeAttribute('data-agent-over')
        t?.setAttribute('data-agent-over', '')
        over = t
      }
    }
    const end = (ev: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      over?.removeAttribute('data-agent-over')
      setGhost(null)
      if (dragged.current && ev.type === 'pointerup' && target(ev.clientX, ev.clientY)) {
        eventBus.emit('agent:insertMention', { name: def.name })
      }
      // The click that ends a drag fires right after pointerup; clear the flag once it's had its chance,
      // or a drop elsewhere (no click on the row) would swallow the row's next real click.
      setTimeout(() => { dragged.current = false }, 0)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  /** True for the click that ends a drag, so it doesn't also open the menu. */
  const wasDrag = () => dragged.current
  return { ghost, start, wasDrag }
}

/** Click: the same as dropping the agent on the message box. */
function mentionInComposer(def: AgentDefinition) {
  if (!document.querySelector('[data-agent-drop]')) return void toast.info('Open a chat to use an agent there.')
  eventBus.emit('agent:insertMention', { name: def.name })
}

const pluginName = (source: string) => {
  const id = source.slice('plugin:'.length)
  return pluginRegistry.get(id)?.name ?? id
}

const SHOWN = 5
type Sort = 'updated' | 'created' | 'name'
const SORTS: [Sort, string][] = [['updated', 'Recently updated'], ['created', 'Recently created'], ['name', 'Name (A–Z)']]

/** Panel preference kept across restarts (only this panel reads it). */
function useStored<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : init
    } catch {
      return init
    }
  })
  const set = useCallback((next: T) => {
    setV(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* storage blocked: keep it for this session */ }
  }, [key])
  return [v, set]
}

function Section({ title, open, onToggle, tools, children }: {
  title: string; open: boolean; onToggle: () => void; tools?: ReactNode; children: ReactNode
}) {
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <button className={styles.toggle} onMouseDown={keepFocus} aria-expanded={open} onClick={onToggle}>
          <Chevron size={13} aria-hidden />
          {title}
        </button>
        {tools}
      </div>
      {open && children}
    </section>
  )
}

function MoreToggle({ total, more, onToggle }: { total: number; more: boolean; onToggle: () => void }) {
  if (total <= SHOWN) return null
  return (
    <button className={styles.more} onMouseDown={keepFocus} onClick={onToggle}>
      {more ? 'Show less' : `Show ${total - SHOWN} more…`}
    </button>
  )
}

export function AgentsPanel() {
  const agents = useAgents()
  const runs = useAgentRuns()
  const userTools = useUserTools()
  const toolFileRef = useRef<HTMLInputElement>(null)
  const [toolsOpen, setToolsOpen] = useStored('jnana.agentsPanel.toolsOpen', true)
  const vaultId = useActiveVaultId()
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [chats, setChats] = useState<ConversationMeta[]>([])
  const [review, setReview] = useState<Record<string, boolean>>({})
  const fileRef = useRef<HTMLInputElement>(null)
  const [agentsOpen, setAgentsOpen] = useStored('jnana.agentsPanel.agentsOpen', true)
  const [chatsOpen, setChatsOpen] = useStored('jnana.agentsPanel.chatsOpen', true)
  const [sort, setSort] = useStored<Sort>('jnana.agentsPanel.sort', 'updated')
  const [pins, setPins] = useStored<string[]>('jnana.agentsPanel.pinned', [])
  const [moreAgents, setMoreAgents] = useState(false)
  const [moreChats, setMoreChats] = useState(false)
  const drag = useAgentDrag()

  const time = (a: AgentDefinition) => {
    const t = agentTimes(a.id)
    return (sort === 'created' ? t?.createdAt : t?.updatedAt) ?? 0
  }
  const ordered = [...agents]
    .sort((a, b) => (sort === 'name' ? 0 : time(b) - time(a)) || a.name.localeCompare(b.name))
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)))
  const items = (def: AgentDefinition) => {
    const pinned = pins.includes(def.id)
    return menuFor(def, {
      label: pinned ? 'Unpin' : 'Pin to top',
      onClick: () => setPins(pinned ? pins.filter((id) => id !== def.id) : [...pins, def.id]),
    })
  }

  const refresh = useCallback(() => {
    listConversations('chat', vaultId)
      .then((rows) => setChats(rows.filter((c) => c.agentId).sort((a, b) => b.updatedAt - a.updatedAt)))
      .catch(() => {})
  }, [vaultId])
  useEffect(() => {
    refresh()
    eventBus.on('ai:conversationSaved', refresh)
    eventBus.on('ai:conversationDeleted', refresh)
    return () => {
      eventBus.off('ai:conversationSaved', refresh)
      eventBus.off('ai:conversationDeleted', refresh)
    }
  }, [refresh])

  const newest = (id: string) =>
    runs.filter((r) => r.conversationId === id).sort((a, b) => b.createdAt - a.createdAt)[0]

  // "Waiting for review": only the newest run per listed chat is checked, and only
  // re-checked when that run changes status/folder (or a review changes), not on every step.
  const [reviewTick, setReviewTick] = useState(0)
  useEffect(() => {
    const h = () => setReviewTick((t) => t + 1)
    eventBus.on('review:changed', h)
    return () => eventBus.off('review:changed', h)
  }, [])
  const checkKey = chats
    .map((c) => {
      const r = newest(c.id)
      return r?.status === 'done' && r.reviewFolderId ? `${c.id}:${r.id}:${r.reviewFolderId}` : ''
    })
    .filter(Boolean)
    .join('|')
  useEffect(() => {
    let off = false
    for (const part of checkKey ? checkKey.split('|') : []) {
      const [chatId, , folderId] = part.split(':')
      Promise.all([listStagedNotes(folderId), listStagedItems(folderId)])
        .then(([n, i]) => { const any = n.length + i.length > 0; if (!off) setReview((p) => (p[chatId] === any ? p : { ...p, [chatId]: any })) })
        .catch(() => {})
    }
    return () => { off = true }
  }, [checkKey, reviewTick])

  const statusOf = (c: ConversationMeta): string => {
    const r = newest(c.id)
    if (!r) return 'Done'
    return STATUS[r.status] ?? (review[c.id] ? 'Waiting for review' : 'Done')
  }

  const open = (e: MouseEvent | KeyboardEvent, def: AgentDefinition) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu({ x: r.left + 8, y: r.bottom, items: items(def) })
  }

  const importFile = async (file: File) => {
    const parsed = parseAgentFile(await file.text())
    if (!parsed.ok) return void toast.error(parsed.errors.join(' '))
    try {
      const saved = await saveUserAgent(parsed.def)
      toast.success(`Imported ${saved.name}.`)
    } catch {
      toast.error("Couldn't import the agent. Please try again.")
    }
  }

  // Opened in the form, not saved: the user sees what it does first.
  const importTool = async (file: File) => {
    const parsed = parseUserToolFile(await file.text())
    if (!parsed.ok) return void toast.error(parsed.errors.join(' '))
    openToolEditor(parsed.tool)
  }

  const toolItems = (t: UserToolInfo) => toolMenu(t, agents.filter((a) => a.tools.includes(t.id)).map((a) => a.name))

  const openSort = (e: MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu({
      x: r.left,
      y: r.bottom,
      items: SORTS.map(([value, label]) => ({ label, checked: sort === value, radio: true, onClick: () => setSort(value) })),
    })
  }

  return (
    <div className={styles.panel}>
      <div className={styles.actions}>
        <button ref={glassControl} className={styles.btn} onMouseDown={keepFocus} onClick={() => openAgentEditor()}>New agent</button>
        <button ref={glassControl} className={styles.btn} onMouseDown={keepFocus} onClick={() => fileRef.current?.click()}>Import</button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void importFile(f)
          }}
        />
      </div>
      <Section
        title="Agents"
        open={agentsOpen}
        onToggle={() => setAgentsOpen(!agentsOpen)}
        tools={
          <button className={styles.icon} onMouseDown={keepFocus} onClick={openSort} title="Sort agents" aria-label="Sort agents" aria-haspopup="menu">
            <ArrowUpDown size={13} aria-hidden />
          </button>
        }
      >
        <ul className={styles.list}>
          {(moreAgents ? ordered : ordered.slice(0, SHOWN)).map((a) => {
            const Icon = agentIcon(a.icon)
            return (
              <li
                key={a.id}
                data-agent-row
                className={styles.row}
                tabIndex={0}
                role="button"
                aria-haspopup="menu"
                title="Click or drag onto the message box to use it · right-click for actions"
                onPointerDown={(e) => drag.start(e, a)}
                onClick={() => { if (!drag.wasDrag()) mentionInComposer(a) }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY, items: items(a) })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                    e.preventDefault()
                    open(e, a)
                  } else if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    mentionInComposer(a)
                  }
                }}
              >
                <Icon size={14} aria-hidden />
                <span className={styles.name}>{a.name}</span>
                {pins.includes(a.id) && <Pin size={12} className={styles.pin} aria-label="Pinned" />}
                {a.source === 'builtin' && <span className={styles.badge}>Built-in</span>}
                {a.source.startsWith('plugin:') && <span className={styles.badge} title={`From ${pluginName(a.source)}`}>Plugin</span>}
              </li>
            )
          })}
        </ul>
        <MoreToggle total={ordered.length} more={moreAgents} onToggle={() => setMoreAgents(!moreAgents)} />
      </Section>
      <Section title="My tools" open={toolsOpen} onToggle={() => setToolsOpen(!toolsOpen)}>
        <div className={styles.actions}>
          <button ref={glassControl} className={styles.btn} onMouseDown={keepFocus} onClick={() => openToolEditor()}>New tool</button>
          <button ref={glassControl} className={styles.btn} onMouseDown={keepFocus} onClick={() => toolFileRef.current?.click()} title="Import a tool from a file" aria-label="Import tool">Import</button>
          <input
            ref={toolFileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void importTool(f)
            }}
          />
        </div>
        {userTools.length === 0 ? (
          <div className={styles.empty}>No tools yet. Make one to give your agents a new ability.</div>
        ) : (
          <ul className={styles.list}>
            {userTools.map((t) => (
              <li
                key={t.id}
                className={styles.row}
                tabIndex={0}
                role="button"
                title="Click to edit · right-click for actions"
                onClick={() => openToolEditor(t)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY, items: toolItems(t) })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                    e.preventDefault()
                    const r = e.currentTarget.getBoundingClientRect()
                    setMenu({ x: r.left + 8, y: r.bottom, items: toolItems(t) })
                  } else if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    openToolEditor(t)
                  }
                }}
              >
                <Wrench size={14} aria-hidden />
                <span className={styles.name}>{t.name}</span>
                {needs(t) && <span className={styles.badge}>{needs(t)}</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Agent chats" open={chatsOpen} onToggle={() => setChatsOpen(!chatsOpen)}>
        {chats.length === 0 ? (
          <div className={styles.empty}>No agent chats yet. Type @ in a chat to run an agent.</div>
        ) : (
          <>
            <ul className={styles.list}>
              {(moreChats ? chats : chats.slice(0, SHOWN)).map((c) => (
                <li key={c.id}>
                  <button
                    className={styles.chat}
                    onMouseDown={keepFocus}
                    onClick={() => eventBus.emit('agent:openChat', { conversationId: c.id })}
                  >
                    <span className={styles.name}>{c.title}</span>
                    <span className={styles.meta}>
                      {agents.find((a) => a.id === c.agentId)?.name ?? 'Deleted agent'} · {statusOf(c)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <MoreToggle total={chats.length} more={moreChats} onToggle={() => setMoreChats(!moreChats)} />
          </>
        )}
      </Section>
      {drag.ghost && (
        <div data-fx-escape className={styles.ghost} style={{ left: drag.ghost.x + 12, top: drag.ghost.y + 8 }} aria-hidden>
          @{drag.ghost.def.name}
        </div>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

