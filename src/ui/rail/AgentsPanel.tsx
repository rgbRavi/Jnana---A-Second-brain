// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Right-rail "Agents" panel: manage agents (right-click menu) and reopen the chats that ran one.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { ArrowUpDown, ChevronDown, ChevronRight, Pin } from 'lucide-react'
import { useAgents } from '../../hooks/useAgents'
import { useAgentRuns } from '../../hooks/useAgentRuns'
import { useActiveVaultId } from '../../hooks/useVaults'
import { agentTimes, deleteUserAgent, duplicateAgent, isGranted, saveUserAgent, setGranted } from '../../core/ai/agent/agentStore'
import { exportAgentFile, parseAgentFile } from '../../core/ai/agent/agentDefinition'
import type { AgentDefinition, AgentRun } from '../../core/ai/agent/agents'
import { listConversations } from '../../core/chat'
import { listStagedNotes } from '../../core/agentRuns'
import { saveTextFile } from '../../core/saveCsv'
import type { ConversationMeta } from '../../types'
import { eventBus } from '../../lib/eventBus'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { ContextMenu, type MenuItem } from '../ContextMenu'
import { agentIcon } from '../agents/agentIcon'
import { openAgentEditor } from '../agents/agentEditorStore'
import styles from './AgentsPanel.module.css'

const keepFocus = (e: MouseEvent) => e.preventDefault()
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'agent'

const STATUS: Partial<Record<AgentRun['status'], string>> = {
  running: 'Running',
  queued: 'Queued',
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

function menuFor(def: AgentDefinition, pin: MenuItem): MenuItem[] {
  const builtin = def.source === 'builtin'
  const exportIt = async () => {
    try {
      await saveTextFile(`${slug(def.name)}.agent.json`, exportAgentFile(def), {
        title: 'Export agent', filterName: 'Agent', extensions: ['json'],
      })
    } catch {
      toast.error("Couldn't export the agent.")
    }
  }
  const remove = async () => {
    const ok = await showConfirmDialog({
      title: 'Delete agent',
      message: `Delete ${def.name}? Chats that ran it keep their history.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (ok) await attempt(() => deleteUserAgent(def.id), 'delete the agent')
  }
  const dup = () => void attempt(() => duplicateAgent(def.id), 'duplicate the agent')
  const grant: MenuItem = {
    label: 'Allow to run without asking',
    checked: isGranted(def),
    onClick: () => void attempt(() => setGranted(def, !isGranted(def)), 'change the setting'),
  }
  return builtin
    ? [pin, { label: 'Duplicate to edit', onClick: dup }, { label: 'Export', onClick: () => void exportIt() }, grant]
    : [
        pin,
        { label: 'Edit', onClick: () => openAgentEditor(def) },
        { label: 'Duplicate', onClick: dup },
        { label: 'Export', onClick: () => void exportIt() },
        grant,
        { label: 'Delete', danger: true, separator: true, onClick: () => void remove() },
      ]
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
      listStagedNotes(folderId)
        .then((n) => !off && setReview((p) => (p[chatId] === n.length > 0 ? p : { ...p, [chatId]: n.length > 0 })))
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
        <button className={styles.btn} onMouseDown={keepFocus} onClick={() => openAgentEditor()}>New agent</button>
        <button className={styles.btn} onMouseDown={keepFocus} onClick={() => fileRef.current?.click()}>Import</button>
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
                title="Agent actions"
                onClick={(e) => open(e, a)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY, items: items(a) })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10') || e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    open(e, a)
                  }
                }}
              >
                <Icon size={14} aria-hidden />
                <span className={styles.name}>{a.name}</span>
                {pins.includes(a.id) && <Pin size={12} className={styles.pin} aria-label="Pinned" />}
                {a.source === 'builtin' && <span className={styles.badge}>Built-in</span>}
              </li>
            )
          })}
        </ul>
        <MoreToggle total={ordered.length} more={moreAgents} onToggle={() => setMoreAgents(!moreAgents)} />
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
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

