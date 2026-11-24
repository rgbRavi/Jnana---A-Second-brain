// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// User-authored Rules: short instructions re-injected to keep long chats on
// track. Backed by the Rust ai_rules table. Mirrors aiWorkspace.ts (presets).
import { invoke } from './ipc'
import { listVaults } from './vaults'
import { listProjects, saveProject } from './aiWorkspace'
import { loadAiConfig, saveAiConfig } from './ai/config'
import { eventBus } from '../lib/eventBus'
import { log } from '../lib/logger'
import { toast } from '../lib/toast'
import type { AiRule } from '../types'

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

export async function listRules(vaultId: string): Promise<AiRule[]> {
  return invoke<AiRule[]>('list_rules', { vaultId })
}
export async function saveRule(rule: AiRule): Promise<void> {
  await invoke('save_rule', { rule })
}
export async function deleteRule(id: string): Promise<void> {
  await invoke('delete_rule', { id })
}
export async function listProjectRules(projectId: string): Promise<string[]> {
  return invoke<string[]>('list_project_rules', { projectId })
}
export async function setProjectRules(projectId: string, ruleIds: string[]): Promise<void> {
  await invoke('set_project_rules', { projectId, ruleIds })
}

export function newRule(vaultId: string): AiRule {
  return { id: newId(), vaultId, name: '', text: '', critical: false, createdAt: Date.now() }
}

const DEFAULT_RULES: Array<Pick<AiRule, 'name' | 'text' | 'critical'>> = [
  { name: 'Ground in notes', text: 'Ground every claim in my actual notes; never invent note contents.', critical: true },
  { name: 'Be concise', text: 'Be concise; lead with the answer, then detail.', critical: false },
  { name: 'Preserve formatting', text: "Preserve my markdown, wikilinks, and formatting; don't rewrite them unasked.", critical: false },
]

/** Seed the built-in rules the first time a vault has none. */
export async function ensureDefaultRules(vaultId: string): Promise<AiRule[]> {
  const existing = await listRules(vaultId)
  if (existing.length > 0) return existing
  const now = Date.now()
  for (const d of DEFAULT_RULES) {
    await saveRule({ id: newId(), vaultId, name: d.name, text: d.text, critical: d.critical, createdAt: now })
  }
  return listRules(vaultId)
}

/** Effective rules for a turn = session-selected ∪ project-inherited, dedup by id. */
export function resolveEffectiveRules(sessionIds: string[], projectIds: string[], all: AiRule[]): AiRule[] {
  const want = new Set([...sessionIds, ...projectIds])
  return all.filter((rule) => want.has(rule.id))
}

/** Render the selected rules into a system-prompt block. '' when empty. */
export function buildRulesSystem(rules: AiRule[]): string {
  const lines = rules.map((rule) => `- ${rule.text.trim()}`).filter((l) => l !== '- ')
  if (lines.length === 0) return ''
  return `Active rules — you MUST follow these throughout the conversation:\n${lines.join('\n')}`
}

/** The always-on instruction text re-sent by the refresh engine ('' when there is none). */
export function buildStandingBlock(parts: { userSystem?: string; projectInstructions?: string }): string {
  const body = [parts.userSystem, parts.projectInstructions].map((p) => p?.trim() ?? '').filter(Boolean)
  if (body.length === 0) return ''
  return `Standing instructions — you MUST keep following these throughout the conversation:\n\n${body.join('\n\n')}`
}

const FOLDED_KEY = 'jnana.rules.folded.v1'

/**
 * One-time, idempotent move of legacy Rules into the instructions the user can see:
 * project-linked rules -> that project's instructions; user-authored unlinked rules ->
 * the global system prompt. Rule rows are never deleted. Never throws.
 */
export async function foldLegacyRules(): Promise<{ moved: number }> {
  try {
    if (localStorage.getItem(FOLDED_KEY)) return { moved: 0 }
  } catch {
    /* storage unavailable: fold anyway, the text-present check keeps it idempotent */
  }
  try {
    const seeded = new Set(DEFAULT_RULES.map((d) => d.text))
    const byId = new Map<string, AiRule>()
    for (const v of await listVaults()) for (const r of await listRules(v.id)) byId.set(r.id, r)

    let moved = 0
    const linked = new Set<string>()
    for (const project of await listProjects()) {
      const ids = await listProjectRules(project.id)
      let instructions = project.instructions ?? ''
      let changed = false
      for (const id of ids) {
        linked.add(id)
        const text = byId.get(id)?.text.trim()
        if (!text || instructions.includes(text)) continue
        instructions = instructions.trim() ? `${instructions.trimEnd()}\n\n${text}` : text
        changed = true
        moved++
      }
      if (changed) await saveProject({ ...project, instructions })
    }

    const texts = new Set<string>()
    for (const r of byId.values()) {
      const text = r.text.trim()
      if (text && !linked.has(r.id) && !seeded.has(text)) texts.add(text)
    }
    if (texts.size > 0) {
      const config = await loadAiConfig()
      // The chat-specific prompt overrides the global one when composed, so fold into whichever is in effect.
      const field = config.chatSystemPrompt?.trim() ? 'chatSystemPrompt' : 'globalSystemPrompt'
      const have = config[field] ?? ''
      const fresh = [...texts].filter((t) => !have.includes(t))
      if (fresh.length > 0) {
        const block = `Rules you added earlier:\n${fresh.map((t) => `- ${t}`).join('\n')}`
        await saveAiConfig({ ...config, [field]: have.trim() ? `${have.trimEnd()}\n\n${block}` : block })
        eventBus.emit('ai:configChanged', undefined)
        moved += fresh.length
      }
    }

    try {
      localStorage.setItem(FOLDED_KEY, '1')
    } catch {
      /* ignore */
    }
    if (moved > 0) {
      toast.info('Your AI Rules were moved into your instructions (Settings -> AI, and each project). You can edit them there.', 8000)
    }
    return { moved }
  } catch (err) {
    log.error('[aiRules] folding legacy rules failed; will retry next launch', err)
    return { moved: 0 }
  }
}

let foldOnce: Promise<{ moved: number }> | null = null
/** Boot entry: runs the fold once per session (StrictMode-safe). */
export function foldLegacyRulesOnce(): Promise<{ moved: number }> {
  return (foldOnce ??= foldLegacyRules())
}
