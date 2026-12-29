// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassCard, glassControl } from '../../lib/glass/glass'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { NavLink } from 'react-router-dom'
import { ArrowDown, Bot, ChevronLeft, Settings, ChevronRight, ChevronDown, FileSearch, GraduationCap, MoreHorizontal, RotateCcw, X } from 'lucide-react'
import type { AgentSource, AiConfig, AiRule, Note, ProjectKnowledge, StoredConversation } from '../../types'
import { DEFAULT_VAULT_ID } from '../../types'
import {
  streamChat,
  buildUserTurn,
  pickAttachments,
  attachmentFromFile,
  attachmentFromPath,
  detectThinking,
  detectVision,
  makeNoteAttachment,
  modelCapabilities,
  hasDeepResearchEndpoint,
  runAgent,
  analyze,
  askNotes,
  generateQuiz,
  type AskTurn,
  type ChatTurn,
  type ChatAttachment,
  type StreamRoute,
  type AgentMessage,
  type AgentStep,
  type ProposedAction,
} from '../../core/ai'
import {
  agentAfterWebMode,
  compactWebStep,
  webContextSteps,
  earlierPagesList,
  effectiveWebMode,
  isToolUnsupportedError,
  markWebProposals,
  nextPageNumber,
  priorWebSources,
  settleReasoning,
  settleVersions,
  agentLeadingSystem,
  showVersion,
  splitThinkTags,
  threadScrollKey,
  isNearBottom,
  appAwarenessSystem,
  attachedNotesBlock,
  settleAgentOffer,
  stripAgentOffer,
  toChatHistory,
  withRunAnswers,
  replyTarget,
  agentReplyHistory,
  TOOLS_UNSUPPORTED_NOTICE,
  versionsToKeep,
  webModeAfterAgent,
  withWebResult,
  commitConvPromptEdit,
  type FreeMessage,
  type ReplyVersion,
} from './freeThread'
import { buildWebSystemBlock, gatherWebContext, type WebContext, type WebMode } from '../../core/ai/webContext'
import { CITATION_INSTRUCTIONS, stripCitationBlock } from '../../core/ai/citations'
import { neutralizeEmbeds } from '../../core/markdown/neutralizeEmbeds'
import { createWebToolState, makeWebTools, WEB_AGENT_SYSTEM } from '../../core/ai/agent/webTools'
import { parseLinks } from '../../core/ai/links'
import { hasWebSearch } from '../../core/ai/config'
import { composeUserSystemPrompt } from '../../core/ai/systemPrompt'
import { emptyAttempt, scoringOf } from '../../core/ai/quizGrade'
import { generateOpenQuiz } from '../../core/ai/quizOpen'
import {
  buildScope,
  buildOpenQuizInput,
  quizOriginOf,
  openScopeHint,
  scopeLabel,
  scopeHint,
  emptyFocus,
  toInputDate,
  ACTION_VERB,
  type FocusAction,
  type FocusState,
} from '../../core/ai/focusedScope'
import { getConversation, renameConversation, deleteConversation, saveConversation, setConversationAgent } from '../../core/chat'
import { cancelRunsForConversation, getRuns, isRunActive, launchRun } from '../../core/ai/agent/runManager'
import { parseAgentMention, leadingAgentMention } from '../../core/ai/agent/mention'
import { AgentChip } from './AgentChip'
import { getAgents, isGranted } from '../../core/ai/agent/agentStore'
import { makeStartAgentTool } from '../../core/ai/agent/startAgentTool'
import type { AgentDefinition } from '../../core/ai/agent/agents'
import { buildPresetSystem, buildProjectGrounding, listProjectKnowledge } from '../../core/aiWorkspace'
import { buildStandingBlock } from '../../core/aiRules'
import { describeAiLayers } from '../../core/ai/aiLayers'
import { goToAiMode } from '../../hooks/aiNav'
import { estimateTokens, refreshState, type InjectionMark } from '../../core/ai/ruleEngine'
import { decideRefresh } from '../../core/ai/ruleDecide'
import { recordRuleEvent, type RefreshTrigger } from '../../core/ai/ruleMetrics'
import { getAdvancedAiSettings } from '../../hooks/useAdvancedAiSettings'
import { useQuizSettings } from '../../hooks/useQuizSettings'
import { useViewState, usePersistentViewState, getViewState, setViewState } from '../../hooks/useViewState'
import { StartedFromLine, type StartedFrom } from './StartedFromLine'
import { useChatHistory, type NewChatOpts } from '../../hooks/useChatHistory'
import { usePresets } from '../../hooks/usePresets'
import { useAgents } from '../../hooks/useAgents'
import { useAgentRuns } from '../../hooks/useAgentRuns'
import { useProjects } from '../../hooks/useProjects'
import { getActiveVaultId, useActiveVaultId } from '../../hooks/useVaults'
import { useNotesContext } from '../../context/NotesContext'
import { serializeAttempt } from '../../plugins/quiz/quizNote'
import { QUIZ_NOTE_KIND } from '../../plugins/quiz'
import { closeFocusPanel, openFocusPanel } from '../../lib/activeFocus'
import { showConfirmDialog } from '../../lib/dialog'
import { isGroundable } from '../../lib/noteTypes'
import {
  getThinkingOverrides,
  getVisionOverrides,
  setThinkingOverride,
  setVisionOverride,
  subscribeThinkingOverrides,
  subscribeVisionOverrides,
} from '../../lib/visionOverride'
import { ContextMenu, type MenuItem } from '../ContextMenu'
import { MarkdownLite } from '../editor/MarkdownLite'
import { openRailPanel } from '../rail/RightRail'
import { FOCUSED_PANEL_ID } from './FocusedMenu'
import { toast } from '../../lib/toast'
import { log } from '../../lib/logger'
import { eventBus } from '../../lib/eventBus'
import { setNoteMode } from '../../views/notes/working/noteModes'
import { ChatComposer, ImageThumb } from './ChatComposer'
import { switchPreset } from './switchPreset'
import { activePreset } from '../../core/ai/presets'
import { AgentSteps } from './AgentSteps'
import { AgentRunMessage } from './AgentRunMessage'
import { confirmAgentLaunch } from '../agents/confirmLaunch'
import { AnalysisCard } from './AnalysisCard'
import { QuizRunner } from './QuizRunner'
import { ProposalCard } from './ProposalCard'
import { WebReplyFooter } from './WebReplyFooter'
import { ThinkingBlock } from './ThinkingBlock'
import styles from './Ai.module.css'

const titleFrom = (messages: FreeMessage[]): string => {
  const firstUser = messages.find((m) => m.role === 'user')
  return (firstUser?.displayText ?? firstUser?.content ?? 'New chat').slice(0, 60)
}

/** Pair prior question→answer text turns for askNotes history (skips cards). */
const toAskHistory = (msgs: FreeMessage[]): AskTurn[] => {
  const turns: AskTurn[] = []
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    const next = msgs[i + 1]
    if (m.role === 'user' && next && next.role === 'assistant' && !next.card && next.content) {
      turns.push({ question: m.displayText ?? m.content, answer: next.content })
    }
  }
  return turns
}

/** A streaming reply hides its trailing citations block; a finished one is already stripped.
 *  Assistant text never auto-loads embeds: injected page text could plant one to exfiltrate. */
const shownText = (m: FreeMessage) => {
  // A model that puts its reasoning inline (`<think>…</think>`) shows it in the Thinking block instead.
  const answer = stripAgentOffer(splitThinkTags(m.content).answer, !!m.pending)
  return neutralizeEmbeds(m.pending ? stripCitationBlock(answer) : answer)
}
/** All of a reply's reasoning: the streamed field plus any inline `<think>` block. */
const reasoningOf = (m: FreeMessage) =>
  [m.reasoning, splitThinkTags(m.content).reasoning].filter(Boolean).join('\n\n')

/** Always-search gathering. gatherWebContext never throws; this is the belt to its braces. */
const gatherWeb = (text: string, msgs: FreeMessage[], config: AiConfig, signal: AbortSignal): Promise<WebContext> =>
  gatherWebContext(text, priorWebSources(msgs), nextPageNumber(msgs), config, signal).catch(() => ({
    pages: [],
    sources: [],
    notice: { kind: 'failed' as const, text: 'Web lookup failed — answered without it.' },
  }))

/**
 * Requests in flight, keyed by conversation id. The reply writes here, so it
 * keeps landing after the user switches chats or leaves the AI view; the visible
 * thread (`ai.free.messages`) only mirrors an entry while its chat is active.
 * Module scope, so it outlives FreeChat unmounting.
 */
interface InflightThread {
  messages: FreeMessage[]
  vaultId: string
  projectId: string | null
  ruleIds: string[]
  systemPrompt: string | null
  controller?: AbortController
  /** The save made at send time — finishing awaits it so the existence check can't race it. */
  saved?: Promise<void>
}
const inflight = new Map<string, InflightThread>()
/** Mounted FreeChat instances — 0 means the user left the AI chat view. */
let chatMounted = 0

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

const chipStyle: React.CSSProperties = {
  background: 'var(--surface-2)',
  border: '1px solid var(--border)',
  borderRadius: '999px',
  padding: '0.15rem 0.55rem',
  fontSize: '0.72rem',
  color: 'var(--text-3)',
}

export function FreeChat({
  config,
  notes: allNotes,
  onOpenNote,
  onReindexAll,
}: {
  config: AiConfig
  notes: Note[]
  /** Open a note (source chips, analysis sources) in the peek modal. */
  onOpenNote: (noteId: string) => void
  /** Re-embed all notes — offered by a quiz card when the index is empty. */
  onReindexAll: (notes: Note[]) => Promise<void>
}) {
  // Persisted via useViewState: the thread survives view switches AND an
  // in-flight stream keeps writing here even if you navigate away (the setters
  // are store-bound, not tied to this component instance).
  const [messages, setMessages] = useViewState<FreeMessage[]>('ai.free.messages', [])
  const [input, setInput] = useViewState('ai.free.input', '')
  const [attachments, setAttachments] = useViewState<ChatAttachment[]>('ai.free.attachments', [])
  // Mode toggles are preferences: they survive a restart (deep research stays per-session — it's slow and costly).
  const [think, setThink] = usePersistentViewState('ai.free.think', true)
  const [deepResearch, setDeepResearch] = useViewState('ai.free.deepResearch', false)
  const [agent, setAgent] = usePersistentViewState('ai.free.agent', false)
  const [webMode, setWebMode] = usePersistentViewState<WebMode>('ai.free.web', 'off')
  const [requestBusy, setBusy] = useViewState('ai.free.busy', false)
  const agents = useAgents()
  const runs = useAgentRuns()
  const [error, setError] = useViewState<string | null>('ai.free.error', null)
  const [pendingSource] = useViewState<StartedFrom | null>('ai.free.pendingSource', null)
  const [loadedSource] = useViewState<StartedFrom | null>('ai.free.loadedSource', null)
  const startedFrom = pendingSource ?? loadedSource

  // Note mutations for applying agent proposals.
  const { create, update } = useNotesContext()

  // Styles & Skills (presets) — selection persists across view switches.
  const { styles: stylePresets, skills: skillPresets, refresh: refreshPresets } = usePresets()
  const [styleId, setStyleId] = useViewState('ai.free.styleId', '')
  const [skillIds, setSkillIds] = useViewState<string[]>('ai.free.skillIds', [])

  // Legacy Rules ticks — no UI or send use any more; kept only so stored conversations round-trip through the conversation.
  const [, setRuleIds] = useViewState<string[]>('ai.free.ruleIds', [])
  // Per-conversation system prompt, edited under Capabilities → Conversation instructions.
  const [convPrompt, setConvPrompt] = useViewState<string>('ai.free.systemPrompt', '')
  // Everything note-facing here (attach picker, grounding, agent, re-index) is
  // limited to the active vault, like the rest of the app.
  const vaultId = useActiveVaultId()
  const notes = useMemo(
    () => allNotes.filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === vaultId),
    [allNotes, vaultId],
  )
  // Notes allowed to ground analyze/ask/quiz (saved web/AI quizzes are not "your notes").
  const groundable = useMemo(() => notes.filter(isGroundable), [notes])
  // The "Analyze last saved note" starter's target: newest plain-markdown note in
  // this vault (typed notes — canvas, quiz — hold JSON, not prose worth analyzing).
  const lastSavedNote = useMemo(
    () =>
      notes
        .filter((n) => !n.kind)
        .reduce<Note | null>((best, n) => ((n.updatedAt ?? n.createdAt) > (best ? (best.updatedAt ?? best.createdAt) : -1) ? n : best), null),
    [notes],
  )

  // Focused (grounded) mode — arm an Analyze/Ask/Quiz action over a note scope.
  const [focus, setFocus] = useViewState<FocusState>('ai.free.focus', emptyFocus)
  const [quizSettings] = useQuizSettings()

  // Collapse the docked Focused-scope rail panel when the chat unmounts.
  useEffect(() => () => closeFocusPanel(), [])

  // Check if history sidebar is collapsed to widen the chat.
  const [collapsed] = useViewState('ai.history.collapsed', false)

  // Projects — the active project grounds the chat with its instructions + knowledge.
  const { projects } = useProjects()
  const [projectId, setProjectId] = useViewState('ai.free.projectId', '')
  const [projectKnowledge, setProjectKnowledge] = useState<ProjectKnowledge[]>([])
  useEffect(() => {
    if (!projectId) {
      setProjectKnowledge([])
      return
    }
    listProjectKnowledge(projectId)
      .then(setProjectKnowledge)
      .catch(() => setProjectKnowledge([]))
  }, [projectId])

  // Per-message actions (right-click) + inline edit.
  const [msgMenu, setMsgMenu] = useState<{ index: number; x: number; y: number } | null>(null)
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editText, setEditText] = useState('')

  // Breadcrumb state
  const [, setForceOpenProject] = useViewState('ai.projects.openId', '')

  // "What the AI sees": the instruction layers behind the next send (preview only).
  const layerProject = projects.find((p) => p.id === projectId)
  const aiLayers = describeAiLayers({
    mode: focus.action ? 'focused' : agent ? 'agent' : 'chat',
    systemPromptSource: config.chatSystemPrompt?.trim() ? 'chat' : config.globalSystemPrompt?.trim() ? 'global' : null,
    conversationInstructions: convPrompt,
    projectName: layerProject?.name,
    projectHasInstructions: !!layerProject?.instructions?.trim(),
    skillNames: skillPresets.filter((s) => skillIds.includes(s.id)).map((s) => s.name),
    styleName: stylePresets.find((s) => s.id === styleId)?.name,
    appText: appAwarenessSystem(agents),
  })
  const [chatTitle, setChatTitle] = useState('New chat')
  const [isRenamingChat, setIsRenamingChat] = useState(false)
  const [chatTitleInput, setChatTitleInput] = useState('')
  const [chatMenu, setChatMenu] = useState<{ x: number; y: number } | null>(null)
  const composerInputRef = useRef<HTMLTextAreaElement>(null)
  // Replying to an agent: derived from the thread; × hides it until the next agent message.
  const [dismissedReply, setDismissedReply] = useState<string | null>(null)
  const target = replyTarget(messages, runs, agents)
  const replyTo = !focus.action && target && target.runId !== dismissedReply ? target : null

  const scrollRef = useRef<HTMLDivElement>(null)
  // Follow the reply only while the user is at the bottom: scrolling up to read
  // unpins, scrolling back down (or a new message) pins again.
  const pinnedRef = useRef(true)
  // "Jump to end" shows once the user is more than a screen above the bottom.
  const [farFromEnd, setFarFromEnd] = useState(false)
  const trackScroll = (el: HTMLElement) => {
    pinnedRef.current = isNearBottom(el)
    setFarFromEnd(!isNearBottom(el, el.clientHeight))
  }
  const jumpToEnd = () => {
    const el = scrollRef.current
    if (!el) return
    pinnedRef.current = true
    const still = parseFloat(getComputedStyle(el).getPropertyValue('--motion-scale')) === 0
    el.scrollTo({ top: el.scrollHeight, behavior: still ? 'auto' : 'smooth' })
  }
  // Re-render when the user flips "Send images to this model" (caps reads the override).
  useSyncExternalStore(subscribeVisionOverrides, getVisionOverrides, getVisionOverrides)
  // …and when they flip "Reasoning model" (the name guess misses new models).
  useSyncExternalStore(subscribeThinkingOverrides, getThinkingOverrides, getThinkingOverrides)
  const caps = modelCapabilities(config.chatModel)
  const visionDetected = detectVision(config.chatModel)
  const changeVision = (on: boolean) =>
    // Store an answer only when it disagrees with the name guess.
    setVisionOverride(config.chatModel, on === visionDetected ? undefined : on)
  const thinkingDetected = detectThinking(config.chatModel)
  const changeReasoning = (on: boolean) =>
    setThinkingOverride(config.chatModel, on === thinkingDetected ? undefined : on)

  // History wiring: load/new come from the drawer via the eventBus.
  // Switching chats never aborts a request — it carries on in `inflight`.
  const resetChat = useCallback((opts?: NewChatOpts) => {
    setBusy(false)
    setMessages([])
    setError(null)
    setInput(opts?.draft ?? '')
    setAttachments(opts?.attachments ?? [])
    setViewState('ai.free.pendingSource', opts?.source ?? null) // a plain new chat clears a stale one
    setViewState('ai.free.loadedSource', null)
    setRuleIds([])
    setConvPrompt('')
    setProjectId(opts?.projectId ?? '') // project-less unless started from a project
  }, [setBusy, setMessages, setError, setInput, setAttachments, setRuleIds, setConvPrompt, setProjectId])

  const loadConv = useCallback(
    (c: StoredConversation) => {
      // A chat with a reply still in flight shows the live thread, not the
      // partial copy saved when it was sent.
      const live = inflight.get(c.id)
      setBusy(!!live)
      if (live) {
        setMessages(live.messages)
      } else {
        try {
          setMessages(JSON.parse(c.messages) as FreeMessage[])
        } catch {
          setMessages([])
        }
      }
      setError(null)
      setInput('')
      setAttachments([])
      setViewState('ai.free.pendingSource', null)
      setViewState('ai.free.loadedSource', c.agentSource ? { kind: c.agentSource, ref: c.agentSourceRef ?? null } : null)
      setRuleIds(c.ruleIds ?? [])
      setConvPrompt(c.systemPrompt ?? '')
      setProjectId(c.projectId || '') // projectId always mirrors the active conversation
    },
    [setBusy, setMessages, setError, setInput, setAttachments, setRuleIds, setConvPrompt, setProjectId],
  )

  // Debounced quiz-answer persistence needs to flush before the active id
  // switches (same ordering cycle AiChat solved) — break it with a ref.
  const persistTimer = useRef<number | null>(null)
  const persistNowRef = useRef<() => void>(() => {})
  const flushPersist = useCallback(() => {
    if (persistTimer.current === null) return
    window.clearTimeout(persistTimer.current)
    persistTimer.current = null
    persistNowRef.current()
  }, [])

  const { persist, setActiveId, activeId, getActiveId } = useChatHistory('chat', loadConv, resetChat, flushPersist)
  // Busy while a request streams OR while one of this chat's agent runs is going.
  const busy = requestBusy || runs.some((r) => r.conversationId === activeId && isRunActive(r.id))

  useEffect(() => {
    chatMounted++
    // Re-sync after remount: a request may have finished while the view was away.
    setBusy(inflight.has(getActiveId()))
    return () => {
      chatMounted--
    }
  }, [getActiveId, setBusy])

  // ── In-flight thread plumbing (see `inflight`) ──
  /** Register a request's thread, show it, and save it right away so the chat
   *  exists in history even if the user switches before any reply arrives. */
  const beginThread = (convId: string, next: FreeMessage[], controller?: AbortController) => {
    const entry: InflightThread = {
      messages: next,
      vaultId: getActiveVaultId(),
      projectId: getViewState<string>('ai.free.projectId') || null,
      ruleIds: getViewState<string[]>('ai.free.ruleIds') ?? [],
      systemPrompt: getViewState<string>('ai.free.systemPrompt') || null,
      controller,
    }
    inflight.set(convId, entry)
    if (getActiveId() === convId) setMessages(next)
    entry.saved = persist(next, null, titleFrom(next), entry.projectId, entry.ruleIds, { id: convId, vaultId: entry.vaultId }, entry.systemPrompt)
  }
  const patchThread = (convId: string, fn: (prev: FreeMessage[]) => FreeMessage[]) => {
    const entry = inflight.get(convId)
    if (!entry) return
    entry.messages = fn(entry.messages)
    if (getActiveId() === convId) setMessages(entry.messages)
  }
  const patchLastReply = (convId: string, patch: Partial<FreeMessage>) =>
    patchThread(convId, (p) => {
      const next = p.slice()
      const last = next[next.length - 1]
      if (last && last.role === 'assistant') next[next.length - 1] = { ...last, ...patch }
      return next
    })
  /** An error belongs to its chat: inline when it's on screen, a toast otherwise. */
  const reportError = (convId: string, message: string) => {
    if (chatMounted > 0 && getActiveId() === convId) setError(message)
    else toast.error(`AI chat “${titleFrom(inflight.get(convId)?.messages ?? [])}”: ${message}`)
  }
  /** Save the finished thread, and tell the user if they're elsewhere. */
  const finishThread = async (convId: string) => {
    const entry = inflight.get(convId)
    if (!entry) return
    patchThread(convId, (p) => {
      const last = p[p.length - 1]
      return last?.role === 'assistant' ? [...p.slice(0, -1), settleVersions(last)] : p
    })
    inflight.delete(convId)
    const onScreen = chatMounted > 0 && getActiveId() === convId
    if (getActiveId() === convId) setBusy(false)
    await entry.saved
    // Deleted while the reply was running? Don't resurrect it.
    const exists = await getConversation(convId).then(() => true, () => false)
    if (!exists) return
    await persist(entry.messages, null, titleFrom(entry.messages), entry.projectId, entry.ruleIds, {
      id: convId,
      vaultId: entry.vaultId,
    }, entry.systemPrompt)
    if (!onScreen) toast.success(`AI replied in “${titleFrom(entry.messages)}” — open it from Chat history.`)
  }

  const persistNow = useCallback(() => {
    const m = getViewState<FreeMessage[]>('ai.free.messages') ?? []
    void persist(
      m,
      null,
      titleFrom(m),
      getViewState<string>('ai.free.projectId') || null,
      getViewState<string[]>('ai.free.ruleIds') ?? [],
      undefined,
      getViewState<string>('ai.free.systemPrompt') || null,
    )
  }, [persist])
  persistNowRef.current = persistNow

  // Conversation instructions were edited and left: keep a running reply's late save from reverting them, then save.
  const commitConvPrompt = useCallback(() => {
    commitConvPromptEdit(
      inflight, getActiveId(), getViewState<string>('ai.free.systemPrompt') ?? '',
      (getViewState<FreeMessage[]>('ai.free.messages') ?? []).length, persistNow,
    )
  }, [getActiveId, persistNow])

  // Debounced persist for quiz answer edits (per-keystroke IPC would be one
  // round-trip per character); a scoring event persists immediately instead.
  const persistSoon = useCallback(() => {
    if (persistTimer.current !== null) window.clearTimeout(persistTimer.current)
    persistTimer.current = window.setTimeout(() => {
      persistTimer.current = null
      persistNow()
    }, 800)
  }, [persistNow])

  // Flush a pending edit on unmount so closing the view within 800ms doesn't drop it.
  useEffect(() => () => flushPersist(), [flushPersist])

  useEffect(() => {
    getConversation(activeId)
      .then(c => setChatTitle(c.title || 'Untitled'))
      .catch(() => setChatTitle(titleFrom(messages)))
  }, [activeId, messages])

  const commitChatRename = async () => {
    const title = chatTitleInput.trim()
    setIsRenamingChat(false)
    if (!title || title === chatTitle) return
    await renameConversation(activeId, title, Date.now()).catch(e => console.error(e))
    setChatTitle(title)
    eventBus.emit('ai:conversationSaved', { mode: 'chat' })
  }

  const handleDeleteChat = async () => {
    const ok = await showConfirmDialog({
      title: 'Delete chat',
      message: `“${chatTitle}” and all its messages will be deleted. This can't be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    inflight.get(activeId)?.controller?.abort()
    await deleteConversation(activeId).catch(e => console.error(e))
    resetChat()
    eventBus.emit('ai:conversationDeleted', { mode: 'chat' })
    eventBus.emit('ai:newChat', { mode: 'chat' })
  }

  const handleChangeProject = async (newProjectId: string | null) => {
    try {
      const c = await getConversation(activeId)
      c.projectId = newProjectId
      c.updatedAt = Date.now()
      await saveConversation(c)
      setProjectId(newProjectId || '')
      eventBus.emit('ai:conversationSaved', { mode: 'chat' })
    } catch (e) {
      console.error(e)
    }
  }

  // Follow the thread's growth only — not edits inside a card (quiz answers).
  const scrollKey = threadScrollKey(messages)
  const messageCount = messages.length
  const lastCount = useRef(messageCount)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    // A new message (a send, a chat switch) always shows the end; a growing reply
    // only drags the view along when the user hasn't scrolled up.
    if (messageCount !== lastCount.current) pinnedRef.current = true
    lastCount.current = messageCount
    if (pinnedRef.current) el.scrollTop = el.scrollHeight
    // A reply growing below the view can put the end a screen away without a scroll event.
    setFarFromEnd(!isNearBottom(el, el.clientHeight))
  }, [scrollKey, messageCount])

  const handleAttach = async () => {
    try {
      const picked = await pickAttachments()
      if (picked.length) setAttachments((prev) => [...prev, ...picked])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const addAttachmentsFrom = async <T,>(items: T[], make: (item: T) => Promise<ChatAttachment>) => {
    try {
      const made: ChatAttachment[] = []
      for (const item of items) made.push(await make(item))
      setAttachments((prev) => [...prev, ...made])
      if (!caps.vision && made.some((a) => a.kind === 'image')) {
        toast.info(`${config.chatModel || 'This model'} isn't set to receive images — turn on Attach → "Send images to this model" if it can.`)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const removeAttachment = (id: string) => setAttachments((prev) => prev.filter((a) => a.id !== id))

  const addNote = async (note: Note) => {
    // Avoid duplicates.
    if (attachments.some((a) => a.noteId === note.id)) return
    try {
      const att = await makeNoteAttachment(note)
      setAttachments((prev) => [...prev, att])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const toggleThread = (id: string) =>
    setAttachments((prev) => prev.map((a) => (a.id === id ? { ...a, includeThread: !a.includeThread } : a)))

  // ── Focused (grounded) send: route to analyze / askNotes / generateQuiz and
  //    render the result as an assistant card in the same thread. ──
  // `keepComposer`: a Retry/Edit re-run must not wipe the user's current draft.
  // `versions`: earlier answers a Retry keeps (see freeThread.ts).
  const runFocused = async (f: FocusState, text: string, keepComposer = false, versions?: ReplyVersion[]) => {
    const action = f.action
    if (!action || busy) return
    const openInput = buildOpenQuizInput(f)
    const origin = action === 'quiz' ? quizOriginOf(f) : 'notes'
    const scope = origin === 'notes' ? buildScope(f) : null
    if (origin !== 'notes' ? !openInput : !scope) {
      setError(origin !== 'notes' ? openScopeHint(origin) : scopeHint(f.scopeKind))
      return
    }
    const question = text.trim()
    if (action === 'ask' && !question) {
      setError('Type a question to ask about this scope.')
      return
    }

    setError(null)
    setBusy(true)
    if (!keepComposer) {
      setInput('')
      setAttachments([])
    }

    // Capture prior turns for Ask history BEFORE appending this turn.
    const convId = getActiveId()
    const priorMsgs = getViewState<FreeMessage[]>('ai.free.messages') ?? []
    const label = scopeLabel(f)
    const reqText = action === 'ask' ? question : `${ACTION_VERB[action]} — ${label}`
    beginThread(convId, [
      ...priorMsgs,
      { role: 'user', content: reqText, displayText: reqText, focus: f },
      { role: 'assistant', content: '', pending: true, versions },
    ])
    const patchLast = (patch: Partial<FreeMessage>) => patchLastReply(convId, patch)
    const grounding = { contextTokens: getAdvancedAiSettings().noteContextTokens }

    try {
      if (action === 'analyze') {
        const result = await analyze(scope!, config, groundable, grounding)
        patchLast({ card: { type: 'analysis', result }, pending: false })
      } else if (action === 'quiz') {
        const { questions, reason, meta } = openInput
          ? await generateOpenQuiz(openInput, config, quizSettings, vaultId, grounding)
          : await generateQuiz(scope!, config, groundable, quizSettings, vaultId, grounding)
        patchLast({ card: { type: 'quiz', attempt: emptyAttempt(questions, label, scoringOf(quizSettings), meta), reason }, pending: false })
      } else {
        const res = await askNotes(scope!, question, toAskHistory(priorMsgs), config, groundable, grounding)
        patchLast({ content: res.answer, sources: res.sourceNotes, pending: false })
      }
    } catch (e) {
      reportError(convId, e instanceof Error ? e.message : 'Focused request failed.')
      // Drop the empty reply; the request stays in the thread with its Retry button.
      // A retry keeps its reply so finishThread can restore the previous answer.
      patchThread(convId, (p) => {
        const last = p[p.length - 1]
        if (!last || last.role !== 'assistant' || !last.pending) return p
        return last.versions?.length ? [...p.slice(0, -1), { ...last, pending: false }] : p.slice(0, -1)
      })
    } finally {
      await finishThread(convId)
    }
  }

  /** Start a named-agent run that belongs to this chat: the assistant message only carries the
   *  run's id; the run store holds the rest. Returns false (after a toast) if it didn't start. */
  const launchAgentInChat = async (def: AgentDefinition, prompt: string, convId: string, userMsg?: FreeMessage, history?: { role: 'user' | 'assistant'; content: string }[]): Promise<boolean> => {
    let runId: string
    try {
      const run = await launchRun(def.id, prompt, getActiveVaultId(), {
        conversationId: convId,
        skillIds: getViewState<string[]>('ai.free.skillIds') ?? [],
        ...(history && { history }),
      })
      runId = run.id
    } catch (e) {
      log.error('Starting the agent run failed', e)
      toast.error("Couldn't start the run. Please try again.")
      return false
    }
    const base = getViewState<FreeMessage[]>('ai.free.messages') ?? []
    beginThread(convId, [...base, ...(userMsg ? [userMsg] : []), { role: 'assistant', content: '', agentRunId: runId }])
    const source = getViewState<{ kind: AgentSource; ref: string | null } | null>('ai.free.pendingSource')
    setViewState('ai.free.pendingSource', null)
    try {
      await inflight.get(convId)?.saved // the chat row must exist before it can carry the agent
      await setConversationAgent(convId, def.id, source?.kind ?? 'chat', source?.ref ?? null)
      if (convId === getActiveId()) setViewState('ai.free.loadedSource', source)
    } catch (e) {
      log.error('Tagging the chat with its agent failed', e)
      toast.error("Couldn't tag the chat with its agent.")
    }
    await finishThread(convId)
    return true
  }

  const send = async (opts?: { text?: string; atts?: ChatAttachment[]; versions?: ReplyVersion[] }) => {
    if (busy) return
    // `opts.text` is set by edit-&-retry; otherwise use the composer.
    const explicit = typeof opts?.text === 'string'
    const text = (explicit ? (opts!.text as string) : input).trim()
    const atts = opts?.atts ?? (explicit ? [] : attachments)
    // Grounded mode routes to the focused pipeline. Edit/Retry pass `text` and
    // never land here for a Focused turn — they re-run it via its stored `focus`.
    // Read the armed state from the store, not the closure — the rail panel can
    // arm it out-of-tree, so the freshest value is authoritative (same reason the
    // rest of send() reads messages/projectId/ruleIds via getViewState).
    const focusNow = getViewState<FocusState>('ai.free.focus') ?? focus
    const goesFocused = !!focusNow.action && !explicit
    if (goesFocused) {
      await runFocused(focusNow, text)
      return
    }
    if (!text && atts.length === 0) return

    // `@Agent prompt`: a background run owned by this chat — works with the Agent toggle on or off.
    let mention = parseAgentMention(text, agents)
    // No mention, but the thread ends with an agent's finished run: this answers that agent.
    let history: ReturnType<typeof agentReplyHistory> | undefined
    if (!mention && !explicit) {
      const thread = getViewState<FreeMessage[]>('ai.free.messages') ?? []
      const to = replyTarget(thread, getRuns(), agents)
      if (to && to.runId !== dismissedReply) {
        mention = { agent: to.agent, prompt: text }
        history = agentReplyHistory(thread, getRuns(), to.agent.id)
      }
    }
    if (mention) {
      const block = attachedNotesBlock(atts, notes)
      if (!mention.prompt && !block) {
        toast.info(`Tell ${mention.agent.name} what to do after its name.`)
        return // text stays in the box
      }
      if (!history && !(await confirmAgentLaunch(mention.agent))) return // text stays in the box
      const convId = getActiveId()
      const ok = await launchAgentInChat(
        mention.agent,
        mention.prompt && block ? `${mention.prompt}\n\n${block}` : mention.prompt || block,
        convId,
        { role: 'user', content: text, displayText: text, attachments: atts },
        history,
      )
      if (ok && !explicit) {
        setInput('')
        setAttachments([])
        setError(null)
      }
      return
    }

    setViewState('ai.free.pendingSource', null) // a plain send drops a stale "started from" source
    setError(null)
    setBusy(true)
    if (!explicit) {
      setInput('')
      setAttachments([])
    }

    // Capture prior turns from the store (fresh — edit-&-retry truncates first).
    // The request belongs to the chat it was sent from, even if the user switches
    // chats while attachments/rules below are still resolving.
    const convId = getActiveId()
    const baseMsgs = getViewState<FreeMessage[]>('ai.free.messages') ?? []
    const prior: ChatTurn[] = toChatHistory(withRunAnswers(baseMsgs, getRuns()))

    let userTurn: ChatTurn
    let warnings: string[] = []
    try {
      const built = await buildUserTurn(text, atts, config.chatModel, notes, {
        pdfPageCap: getAdvancedAiSettings().pdfPageImages,
        earlier: baseMsgs.flatMap((m) => m.attachments ?? []),
      })
      userTurn = built.turn
      warnings = built.warnings
    } catch (e) {
      setBusy(false)
      setError(e instanceof Error ? e.message : String(e))
      return
    }

    // Instruction reminders: the engine re-sends the user's own instruction layers (system prompt,
    // chat instructions, project instructions) near the tail on a cadence, so long chats don't
    // forget them. Resolved once per send, shared by the agent and chat branches. An engine
    // failure must never block a send — it degrades to "no reminder".
    const cfg = getAdvancedAiSettings()
    // The user's own system prompt (chat/global + this conversation's) — Agent/Hybrid and plain chat only.
    const userSystem = composeUserSystemPrompt({
      chat: config.chatSystemPrompt,
      global: config.globalSystemPrompt,
      conversation: getViewState<string>('ai.free.systemPrompt') ?? '',
    })
    const activeProjectId = getViewState<string>('ai.free.projectId') || ''
    const query = text
    const projectInstructions = agent ? '' : (projects.find((p) => p.id === activeProjectId)?.instructions ?? '')
    const rulesBlock = buildStandingBlock({ userSystem, projectInstructions })
    const effectiveRules: AiRule[] = rulesBlock
      ? [{ id: 'standing', vaultId, name: 'Instructions', text: rulesBlock, critical: false, createdAt: 0 }]
      : []

    // Refresh decision (drift/violation are async; cheap strategies are instant). The turn/token
    // counters restart from the last injection of THIS conversation (B1).
    const turnIndex = prior.filter((m) => m.role === 'user').length + 1
    const totalTokens = estimateTokens(prior.map((m) => m.content).join('\n'))
    const anchorText = getViewState<string>('ai.free.ruleAnchor') ?? ''
    const recentTurns = prior.slice(-4).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
    let refreshFired = false
    let trigger: RefreshTrigger = 'none'
    if (rulesBlock) {
      try {
        const mark = getViewState<InjectionMark | undefined>('ai.free.ruleInjected')
        const decided = await decideRefresh(refreshState(mark, convId, turnIndex, totalTokens), cfg, config, { latestUserText: query, anchorText, rules: effectiveRules, recentTurns })
        refreshFired = decided.refresh
        trigger = decided.trigger
      } catch (e) {
        log.warn('Instruction reminder skipped', e)
      }
    }
    if (refreshFired) {
      setViewState('ai.free.ruleAnchor', query)
      setViewState<InjectionMark | undefined>('ai.free.ruleInjected', { convId, turn: turnIndex, tokens: totalTokens })
    }

    const controller = new AbortController()
    beginThread(
      convId,
      [
        ...baseMsgs,
        { role: 'user', content: userTurn.content, displayText: text, attachments: atts },
        { role: 'assistant', content: '', pending: true, versions: opts?.versions },
      ],
      controller,
    )
    if (warnings.length) reportError(convId, warnings.join('  '))

    // Web access: `effectiveWeb` (never raw webMode — hybrid without a provider is off).
    const budget = cfg.noteContextTokens
    const checked = cfg.webCitations === 'checked'
    const finishWeb = (web: Parameters<typeof withWebResult>[1], cited: boolean, patch: Partial<FreeMessage> = {}) =>
      patchThread(convId, (p) => {
        const last = p[p.length - 1]
        return last?.role === 'assistant' ? [...p.slice(0, -1), withWebResult({ ...last, ...patch }, web, cited)] : p
      })

    // ── Agent mode: tool-loop over the vault (writes staged as proposals) ──
    if (agent) {
      // Skills can name agents they may start. A granted start happens mid-turn, so it must not
      // touch the thread (launchAgentInChat would clobber it): collect the run ids and append
      // their messages after the reply instead.
      const startedRuns: string[] = []
      const activeSkillIds = getViewState<string[]>('ai.free.skillIds') ?? []
      const allowedIds = new Set(skillPresets.filter((s) => activeSkillIds.includes(s.id)).flatMap((s) => s.agents ?? []))
      const agentLead = agentLeadingSystem(userSystem, skillPresets.filter((s) => activeSkillIds.includes(s.id)))
      const allowedAgents = getAgents().filter((a) => allowedIds.has(a.id))
      const startTools = allowedAgents.length
        ? [
            makeStartAgentTool({
              agents: allowedAgents,
              isGranted,
              launch: async (agentId, prompt) => {
                const run = await launchRun(agentId, prompt, getActiveVaultId(), { conversationId: convId, skillIds: activeSkillIds })
                startedRuns.push(run.id)
                await inflight.get(convId)?.saved // the chat row must exist before it can carry the agent
                await setConversationAgent(convId, agentId, 'chat', null)
              },
            }),
          ]
        : []
      const hybrid = effectiveWeb === 'hybrid'
      const history: AgentMessage[] = prior.map((m) => ({ role: m.role, content: m.content }))
      // Notes attached earlier in the chat, by id: "the note I sent you" shouldn't need a search.
      const attached = attachedNotesBlock([...baseMsgs.flatMap((m) => m.attachments ?? []), ...atts], notes)
      const onStep = (s: AgentStep) =>
        patchThread(convId, (p) => {
          const next = p.slice()
          const last = next[next.length - 1]
          // Page text / search results stay inside runAgent — the thread keeps a short label.
          if (last && last.role === 'assistant') next[next.length - 1] = { ...last, steps: [...(last.steps ?? []), compactWebStep(s)] }
          return next
        })
      // A thinking model's reasoning, round by round, into the reply's Thinking block.
      const onReasoning = (r: string) =>
        patchThread(convId, (p) => {
          const last = p[p.length - 1]
          if (last?.role !== 'assistant') return p
          return [...p.slice(0, -1), { ...last, reasoning: last.reasoning ? `${last.reasoning}\n\n${r}` : r }]
        })
      try {
        if (hybrid) {
          // Hybrid: the agent decides when to search/read, within the web-tool budget.
          const prevSources = priorWebSources(baseMsgs)
          const state = createWebToolState(prevSources, nextPageNumber(baseMsgs), parseLinks(text))
          const systemExtra = [WEB_AGENT_SYSTEM, earlierPagesList(prevSources), checked ? CITATION_INSTRUCTIONS : '', attached]
            .filter(Boolean)
            .join('\n\n')
          const result = await runAgent(config, userTurn.content, history, notes, {
            onStep,
            onReasoning,
            signal: controller.signal,
            rulesSystem: refreshFired ? rulesBlock : undefined,
            leadingSystem: agentLead,
            extraTools: [...makeWebTools(state, budget), ...startTools],
            maxSteps: 20,
            systemExtra,
          })
          finishWeb({ pages: state.pages, sources: state.sources }, checked, {
            content: result.answer,
            steps: result.steps.map(compactWebStep),
            proposals: markWebProposals(result.proposals, state.sources),
            pending: false,
          })
        } else if (effectiveWeb === 'always') {
          // Agent + Always: read the web first, hand the pages to the agent as system context.
          const ctx = await gatherWeb(text, baseMsgs, config, controller.signal)
          const webSteps = webContextSteps(ctx.pages, text)
          webSteps.forEach(onStep)
          const { block, pages } = buildWebSystemBlock(ctx, budget)
          const cited = checked && !!block
          const systemExtra = [block, cited ? CITATION_INSTRUCTIONS : '', attached].filter(Boolean).join('\n\n')
          const result = await runAgent(config, userTurn.content, history, notes, {
            onStep,
            onReasoning,
            signal: controller.signal,
            rulesSystem: refreshFired ? rulesBlock : undefined,
            leadingSystem: agentLead,
            extraTools: startTools,
            systemExtra: systemExtra || undefined,
          })
          finishWeb({ pages, sources: ctx.sources, notice: ctx.notice }, cited, {
            content: result.answer,
            steps: [...webSteps, ...result.steps],
            proposals: markWebProposals(result.proposals, ctx.sources),
            pending: false,
          })
        } else {
          const result = await runAgent(config, userTurn.content, history, notes, {
            onStep,
            onReasoning,
            signal: controller.signal,
            rulesSystem: refreshFired ? rulesBlock : undefined,
            leadingSystem: agentLead,
            extraTools: startTools,
            systemExtra: attached || undefined,
          })
          patchLastReply(convId, { content: result.answer, steps: result.steps, proposals: result.proposals, pending: false })
        }
      } catch (e) {
        const toolsUnsupported = hybrid && isToolUnsupportedError(e)
        // Category only — a provider message can carry URLs.
        if (hybrid) log.warn('hybrid web agent failed', { category: toolsUnsupported ? 'tools-unsupported' : 'other' })
        if (toolsUnsupported) {
          patchLastReply(convId, { webNotice: TOOLS_UNSUPPORTED_NOTICE, pending: false })
        } else {
          reportError(convId, e instanceof Error ? e.message : String(e))
          patchLastReply(convId, { pending: false })
        }
      } finally {
        if (cfg.logMetrics && rulesBlock) {
          recordRuleEvent({
            ts: Date.now(),
            convId: activeId,
            strategy: cfg.refreshStrategy,
            selection: cfg.selection,
            ruleCount: effectiveRules.length,
            refreshFired,
            approxTokensAdded: refreshFired ? estimateTokens(rulesBlock) : 0,
            trigger,
          })
        }
        if (startedRuns.length) patchThread(convId, (p) => [...p.slice(0, -1), ...(p.length ? [settleVersions(p[p.length - 1])] : []), ...startedRuns.map((id): FreeMessage => ({ role: 'assistant', content: '', agentRunId: id }))])
        await finishThread(convId)
      }
      return
    }

    // Deep research routes to its own endpoint when one is configured; otherwise
    // it's a best-effort system-prompt directive on the normal chat model.
    const useDrEndpoint = deepResearch && hasDeepResearchEndpoint(config)
    const route: StreamRoute | undefined = useDrEndpoint
      ? { target: 'deepResearch', provider: config.deepResearchProvider, model: config.deepResearchModel }
      : undefined

    // System prompt = project grounding + selected Style + Skills (+ deep-research).
    const systemParts: string[] = []
    const activeProject = projects.find((p) => p.id === projectId)
    if (activeProject) {
      try {
        const grounding = await buildProjectGrounding(activeProject, projectKnowledge, notes)
        if (grounding) systemParts.push(grounding)
      } catch (e) {
        console.error('Failed to build project grounding:', e)
      }
    }
    const presetSystem = buildPresetSystem(
      stylePresets.find((s) => s.id === styleId),
      skillPresets.filter((s) => skillIds.includes(s.id)),
    )
    if (presetSystem) systemParts.push(presetSystem)
    if (deepResearch && !useDrEndpoint) {
      systemParts.push(
        'Reason thoroughly and methodically: break the problem into steps, weigh multiple angles, and give a comprehensive, well-structured answer.',
      )
    }
    // Plain chat can't touch notes: say so, so a "save this as a note" gets pointed at Agent mode.
    const system: ChatTurn[] = [
      { role: 'system', content: appAwarenessSystem(agents) },
      ...(userSystem ? [{ role: 'system' as const, content: userSystem }] : []),
      ...(systemParts.length ? [{ role: 'system' as const, content: systemParts.join('\n\n') }] : []),
    ]

    // Always search: page data gets its own system turn after the system prompt and
    // before the conversation, so the tail Rules turn still comes after it.
    const ctx = effectiveWeb === 'always' ? await gatherWeb(text, baseMsgs, config, controller.signal) : null
    const web = ctx ? buildWebSystemBlock(ctx, budget) : null
    const cited = checked && !!web?.block
    const webTurn: ChatTurn[] = web?.block
      ? [{ role: 'system', content: cited ? `${web.block}\n\n${CITATION_INSTRUCTIONS}` : web.block }]
      : []

    // Page data must never be the last word before the user turn: Rules follow it whenever it's there.
    const tail: ChatTurn[] = rulesBlock && (refreshFired || webTurn.length > 0) ? [{ role: 'system', content: rulesBlock }] : []
    const turns: ChatTurn[] = [...system, ...webTurn, ...prior, ...tail, userTurn]

    if (cfg.logMetrics && rulesBlock) {
      recordRuleEvent({
        ts: Date.now(),
        convId: activeId,
        strategy: cfg.refreshStrategy,
        selection: cfg.selection,
        ruleCount: effectiveRules.length,
        refreshFired,
        approxTokensAdded: refreshFired ? estimateTokens(rulesBlock) : 0,
        trigger,
      })
    }

    // Reasoning streams separately from the reply; time it from the first thought to the first
    // word of the answer (or the end, if the reply was stopped while still thinking).
    let thinkStart: number | undefined
    let thoughtMs: number | undefined
    const markThought = () => {
      if (thinkStart !== undefined && thoughtMs === undefined) thoughtMs = Date.now() - thinkStart
    }
    const patchLast = (f: (m: FreeMessage) => FreeMessage) =>
      patchThread(convId, (prev) => {
        const last = prev[prev.length - 1]
        return last?.role === 'assistant' ? [...prev.slice(0, -1), f(last)] : prev
      })
    const onReasoning = (delta: string) => {
      thinkStart ??= Date.now()
      patchLast((m) => ({ ...m, reasoning: (m.reasoning ?? '') + delta }))
    }
    const onToken = (delta: string) => {
      if (delta.trim()) markThought()
      patchLast((m) => ({ ...m, content: m.content + delta, ...(thoughtMs !== undefined ? { thoughtMs } : {}) }))
    }

    try {
      await streamChat(config, turns, { think, signal: controller.signal, route, onReasoning }, onToken)
    } catch (e) {
      reportError(convId, e instanceof Error ? e.message : String(e))
    } finally {
      markThought()
      // Inline `<think>` reasoning moves out of the reply before citations are checked.
      patchLast((m) => settleAgentOffer(settleReasoning(thoughtMs !== undefined ? { ...m, thoughtMs } : m), text))
      if (ctx && web) finishWeb({ pages: web.pages, sources: ctx.sources, notice: ctx.notice }, cited, { pending: false })
      else patchLastReply(convId, { pending: false })
      await finishThread(convId)
    }
  }

  // ── Applying agent proposals (the confirm half of propose-then-confirm) ──
  const noteByTitle = (title?: string): Note | undefined => {
    const t = (title ?? '').trim().toLowerCase()
    return notes.find((n) => (n.title ?? '').trim().toLowerCase() === t)
  }

  const applyProposal = async (msgIndex: number, p: ProposedAction) => {
    try {
      if (p.kind === 'agent') {
        // The card is the confirmation; no turn is in flight, so a whole new run message is safe.
        const def = getAgents().find((a) => a.id === p.agentId)
        if (!def) {
          toast.error('That agent no longer exists.')
          return
        }
        if (!(await launchAgentInChat(def, p.prompt ?? '', getActiveId()))) return
      } else if (p.kind === 'create') {
        await create(p.title || 'Untitled', p.content || '', undefined, p.tags ?? [])
      } else if (p.kind === 'append') {
        const note = notes.find((n) => n.id === p.noteId)
        if (note) await update(note.id, note.title, `${note.content.trimEnd()}\n\n${p.text ?? ''}`.trim())
      } else if (p.kind === 'tags') {
        const note = notes.find((n) => n.id === p.noteId)
        if (note) await update(note.id, note.title, note.content, p.tags ?? [])
      } else if (p.kind === 'link') {
        const src = noteByTitle(p.sourceTitle)
        if (!src) throw new Error(`Apply “Create ${p.sourceTitle}” first (or use Apply all).`)
        const wl = `[[${p.targetTitle}]]`
        if (!src.content.includes(wl)) await update(src.id, src.title, `${src.content.trimEnd()}\n\n${wl}\n`)
      }
      setMessages((prev) =>
        prev.map((m, i) => (i === msgIndex ? { ...m, appliedIds: [...(m.appliedIds ?? []), p.id] } : m)),
      )
      persistNow() // or the chat reloads without the mark and offers Apply again
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  /** Apply every pending proposal as a batch. All edits to a note (links/
   *  appends/tags) accumulate into ONE save — and a *new* note is created exactly
   *  once with its links already in the content. Saving a created note twice
   *  (create then update) makes the first save's empty-link sync race the
   *  second's and delete the just-added links, which is why links showed in the
   *  note but not the graph. */
  const applyAllProposals = async (msgIndex: number) => {
    const msg = (getViewState<FreeMessage[]>('ai.free.messages') ?? [])[msgIndex]
    if (!msg?.proposals) return
    // Agent starts cost money: each needs its own Start click, never a batch.
    const pending = msg.proposals.filter((p) => p.kind !== 'agent' && !msg.appliedIds?.includes(p.id) && !msg.skippedIds?.includes(p.id))
    if (pending.length === 0) return

    type Edit = { id?: string; title: string; content: string; tags?: string[]; isNew: boolean }
    const edits = new Map<string, Edit>() // key = lowercased title
    const resolveEdit = (title?: string): Edit | undefined => {
      const key = (title ?? '').trim().toLowerCase()
      if (!key) return undefined
      const existing = edits.get(key)
      if (existing) return existing
      const note = noteByTitle(title)
      if (!note) return undefined
      const e: Edit = { id: note.id, title: note.title, content: note.content, isNew: false }
      edits.set(key, e)
      return e
    }

    // Register creates first so links can target a note this batch will make.
    for (const p of pending.filter((p) => p.kind === 'create')) {
      edits.set((p.title ?? '').trim().toLowerCase(), { title: p.title || 'Untitled', content: p.content || '', tags: p.tags ?? [], isNew: true })
    }
    for (const p of pending.filter((p) => p.kind !== 'create')) {
      if (p.kind === 'append') {
        const note = notes.find((n) => n.id === p.noteId)
        const e = note ? resolveEdit(note.title) : undefined
        if (e) e.content = `${e.content.trimEnd()}\n\n${p.text ?? ''}`.trim()
      } else if (p.kind === 'tags') {
        const note = notes.find((n) => n.id === p.noteId)
        const e = note ? resolveEdit(note.title) : undefined
        if (e) e.tags = p.tags ?? []
      } else if (p.kind === 'link') {
        const e = resolveEdit(p.sourceTitle)
        const wl = `[[${p.targetTitle}]]`
        if (e && !e.content.includes(wl)) e.content = `${e.content.trimEnd()}\n\n${wl}\n`
      }
    }

    try {
      for (const e of edits.values()) {
        if (e.isNew) await create(e.title, e.content, undefined, e.tags ?? [])
        else await update(e.id as string, e.title, e.content, e.tags)
      }
      setMessages((prev) => prev.map((m, i) => (i === msgIndex ? { ...m, appliedIds: [...(m.appliedIds ?? []), ...pending.map((p) => p.id)] } : m)))
      persistNow()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  /** A note the agent created, on the Desk in reading view. */
  const openCreated = (title: string) => {
    const note = noteByTitle(title)
    if (!note) {
      toast.error(`Couldn't find “${title}”. It may have been renamed or deleted.`)
      return
    }
    setNoteMode(note.id, 'read')
    eventBus.emit('note:navigate', note)
  }

  const skipProposal = (msgIndex: number, id: string) => {
    setMessages((prev) => prev.map((m, i) => (i === msgIndex ? { ...m, skippedIds: [...(m.skippedIds ?? []), id] } : m)))
    persistNow()
  }

  // ── Per-message actions ──
  const deleteMessage = (index: number) => {
    setMessages((prev) => prev.filter((_, i) => i !== index))
    setMsgMenu(null)
    persistNow()
  }
  const deleteFrom = (index: number) => {
    setMessages((prev) => prev.slice(0, index))
    setMsgMenu(null)
    persistNow()
  }
  const forkFrom = (index: number) => {
    const all = getViewState<FreeMessage[]>('ai.free.messages') ?? []
    const slice = all.slice(0, index + 1)
    setActiveId(newId())
    setMessages(slice)
    setMsgMenu(null)
    persistNow()
  }
  const startEdit = (index: number) => {
    const m = messages[index]
    setEditText(m.displayText ?? m.content)
    setEditingIndex(index)
    setMsgMenu(null)
  }
  const submitEdit = async () => {
    const idx = editingIndex
    const text = editText.trim()
    setEditingIndex(null)
    if (idx == null || !text) return
    const focusOf = messages[idx]?.focus
    setMessages((prev) => prev.slice(0, idx)) // drop the old message + everything after
    if (focusOf?.action) await runFocused(focusOf, text, true)
    else await send({ text })
  }
  /** What "Copy message" puts on the clipboard — what the user saw, not the
   *  attachment-expanded prompt. Cards (quiz/analysis) have no text. */
  const copyableText = (m?: FreeMessage) => (m ? (m.role === 'user' ? (m.displayText ?? m.content) : m.content) : '')
  const copyMessage = async (index: number) => {
    setMsgMenu(null)
    try {
      await navigator.clipboard.writeText(copyableText(messages[index]))
      toast.success('Message copied.', 2000)
    } catch (e) {
      log.error('Failed to copy message', e)
      toast.error('Could not copy the message.')
    }
  }
  const openMenu = (e: React.MouseEvent, index: number) => {
    e.preventDefault()
    setMsgMenu({ index, x: e.clientX, y: e.clientY })
  }
  /** Re-run a user prompt: drop everything from it onward, then resend it. */
  const retryMessage = async (index: number) => {
    const m = messages[index]
    if (!m || m.role !== 'user') return
    const text = m.displayText ?? m.content
    const atts = m.attachments ?? []
    const versions = versionsToKeep(messages[index + 1])
    setMsgMenu(null)
    setMessages((prev) => prev.slice(0, index))
    if (m.focus?.action) await runFocused(m.focus, text, true, versions)
    else await send({ text, atts, versions })
  }
  const switchVersion = (index: number, target: number) => {
    setMessages((prev) => prev.map((m, j) => (j === index ? showVersion(m, target) : m)))
    persistNow()
  }
  // Retry re-runs the newest prompt only — older ones have later turns built on them.
  // It sits under that prompt's reply, or under the prompt when it has none (a failed send).
  const lastUserIndex = messages.map((m) => m.role).lastIndexOf('user')
  const retryButton = (userIndex: number) => (
    <button
      onClick={() => void retryMessage(userIndex)}
      disabled={busy}
      title="Retry this prompt"
      aria-label="Retry this prompt"
      style={{
        background: 'transparent',
        border: 'none',
        color: 'var(--text-3)',
        cursor: busy ? 'not-allowed' : 'pointer',
        lineHeight: 1,
        padding: '2px 4px',
        display: 'inline-flex',
      }}
    >
      <RotateCcw size={15} />
    </button>
  )

  /** Open the per-message menu from its visible "⋯" button (keyboard-reachable
   *  twin of the right-click menu). */
  const openMenuFrom = (e: React.MouseEvent<HTMLElement>, index: number) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMsgMenu({ index, x: r.left, y: r.bottom + 4 })
  }
  const messageMenuItems = (index: number): MenuItem[] => {
    const m = messages[index]
    return [
      ...(copyableText(m) ? [{ label: 'Copy message', onClick: () => void copyMessage(index) }] : []),
      ...(m?.role === 'user' ? [{ label: 'Edit & retry', onClick: () => startEdit(index), disabled: busy }] : []),
      { label: 'Fork from here', onClick: () => forkFrom(index) },
      { label: 'Delete from here', onClick: () => deleteFrom(index), separator: true },
      { label: 'Delete message', onClick: () => deleteMessage(index), danger: true },
    ]
  }

  // ── Modes: a Focused action and Agent can't combine (a Focused send never
  //    reaches the agent loop), so arming one turns the other off and says so.
  const updateFocus = (updater: (f: FocusState) => FocusState) => {
    const prev = getViewState<FocusState>('ai.free.focus') ?? focus
    const next = updater(prev)
    setFocus(next)
    if (next.action && getViewState<boolean>('ai.free.agent')) {
      setAgent(false)
      setWebMode(webModeAfterAgent(getViewState<WebMode>('ai.free.web') ?? 'off', false))
      toast.info(`Edit notes turned off — ${ACTION_VERB[next.action]} works from your notes directly.`)
    }
  }
  const changeAgent = (on: boolean) => {
    const f = getViewState<FocusState>('ai.free.focus') ?? focus
    if (on && f.action) {
      setFocus({ ...f, action: null })
      closeFocusPanel()
      toast.info(`${ACTION_VERB[f.action]} turned off — Edit notes can't run alongside a note action.`)
    }
    setAgent(on)
    setWebMode(webModeAfterAgent(getViewState<WebMode>('ai.free.web') ?? webMode, on))
  }
  const effectiveWeb = effectiveWebMode(webMode, hasWebSearch(config))
  const changeWebMode = (m: WebMode) => {
    setWebMode(m)
    if (agentAfterWebMode(m, agent) !== agent) changeAgent(true)
  }

  // ── Empty-state starters: set a mode up, never send on their own.
  const armFocused = (action: FocusAction, patch: Partial<FocusState> = {}) => {
    updateFocus((f) => ({ ...f, ...patch, action }))
    openFocusPanel()
    openRailPanel(FOCUSED_PANEL_ID)
  }
  const startWeekQuiz = () => {
    const now = Date.now()
    armFocused('quiz', {
      scopeKind: 'time',
      fromStr: toInputDate(new Date(now - 6 * 24 * 60 * 60 * 1000)),
      toStr: toInputDate(new Date(now)),
    })
  }
  const startAsk = () => {
    armFocused('ask')
    composerInputRef.current?.focus()
  }
  const startAnalyzeLast = () => {
    if (!lastSavedNote) return
    armFocused('analyze', {
      scopeKind: 'note',
      selectedNotes: [{ id: lastSavedNote.id, title: lastSavedNote.title?.trim() || 'Untitled' }],
    })
  }

  if (!config.enabled) {
    return (
      <div className={styles.panel}>
        <p className={styles.disabledNote}>
          AI is disabled. Open <strong>Settings</strong>, enable it and set a chat provider to use AI Chat.
        </p>
      </div>
    )
  }

  const activeProject = projects.find((p) => p.id === projectId)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* Header: breadcrumb + model */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', paddingBottom: '0.6rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.9rem' }}>
          {activeProject ? (
            <>
              <button 
                onClick={() => {
                  setForceOpenProject(activeProject.id)
                  goToAiMode('projects')
                }}
                style={{ background: 'none', border: 'none', color: 'var(--text-2)', cursor: 'pointer', padding: 0, fontWeight: 500 }}
              >
                {activeProject.name}
              </button>
              <span style={{ color: 'var(--text-3)' }}>/</span>
            </>
          ) : null}
          
          {isRenamingChat ? (
            <input
              autoFocus
              value={chatTitleInput}
              onChange={e => setChatTitleInput(e.target.value)}
              onBlur={commitChatRename}
              onKeyDown={e => {
                if (e.key === 'Enter') commitChatRename()
                if (e.key === 'Escape') setIsRenamingChat(false)
              }}
              style={{
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                color: 'var(--text-1)',
                fontSize: '0.9rem',
                padding: '0.1rem 0.3rem',
                width: '180px'
              }}
            />
          ) : (
            <button
              type="button"
              className={styles.chatTitleBtn}
              aria-haspopup="menu"
              aria-expanded={!!chatMenu}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setChatMenu(chatMenu ? null : { x: r.left, y: r.bottom + 4 })
              }}
            >
              {chatTitle} <ChevronDown size={14} />
            </button>
          )}
        </div>

        {/* The model in use doubles as the way into AI settings (the view has no other header). */}
        <NavLink to="/settings/ai" className={styles.modelLink} title="AI settings — provider, model, prompts">
          <Settings size={13} aria-hidden />
          {config.chatProvider} · {config.chatModel || 'no model set'}
        </NavLink>
      </div>

      {/* Scrollable message area */}
      <div className={styles.threadArea}>
      <div
        ref={scrollRef}
        onScroll={(e) => trackScroll(e.currentTarget)}
        style={{ height: '100%', overflowY: 'auto' }}
      >
        <div style={{ maxWidth: collapsed ? '920px' : '760px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.85rem', paddingBottom: '0.5rem', transition: 'max-width var(--dur-base) var(--motion-ease)' }}>
          <StartedFromLine from={startedFrom} />
          {messages.length === 0 ? (
            <div className={styles.starters}>
              <p className={styles.startersLead}>Start from your notes, or just talk.</p>
              <div className={styles.starterList}>
                <button ref={glassCard} type="button" className={styles.starter} onClick={startWeekQuiz}>
                  <GraduationCap size={17} />
                  <span>
                    <strong>Quiz me on this week's notes</strong>
                    <small>Sets up a quiz over the past 7 days — review the settings, then press Quiz me.</small>
                  </span>
                </button>
                <button ref={glassCard} type="button" className={styles.starter} onClick={startAsk}>
                  <Bot size={17} />
                  <span>
                    <strong>Ask my notes…</strong>
                    <small>Answers only from the notes you pick, with sources.</small>
                  </span>
                </button>
                <button ref={glassCard} type="button" className={styles.starter} onClick={startAnalyzeLast} disabled={!lastSavedNote}>
                  <FileSearch size={17} />
                  <span>
                    <strong>Analyze last saved note</strong>
                    <small>
                      {lastSavedNote
                        ? `“${lastSavedNote.title?.trim() || 'Untitled'}” — summary, key concepts and weak spots.`
                        : 'No notes in this vault yet.'}
                    </small>
                  </span>
                </button>
              </div>
            </div>
          ) : (
            messages.map((m, i) =>
              m.role === 'user' ? (
                <div
                  key={i}
                  className={styles.msgRow}
                  onContextMenu={(e) => openMenu(e, i)}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem' }}
                >
                  {editingIndex === i ? (
                    <div style={{ width: '100%', maxWidth: '85%' }}>
                      <textarea
                        autoFocus
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            void submitEdit()
                          }
                          if (e.key === 'Escape') setEditingIndex(null)
                        }}
                        style={{ width: '100%', minHeight: '60px', background: 'var(--bg)', border: '1px solid var(--accent)', borderRadius: 'var(--radius-sm)', color: 'var(--text-1)', padding: '0.5rem', fontSize: '0.88rem', fontFamily: 'var(--font-body)', resize: 'vertical' }}
                      />
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', marginTop: '0.3rem' }}>
                        <button className={styles.btn} style={{ padding: '0.25rem 0.7rem', fontSize: '0.76rem' }} onClick={() => setEditingIndex(null)}>
                          Cancel
                        </button>
                        <button className={styles.btnPrimary} style={{ padding: '0.25rem 0.7rem', fontSize: '0.76rem' }} onClick={() => void submitEdit()}>
                          Send
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p ref={glassCard} className={styles.chatQ}>{(() => { const t = m.displayText ?? m.content; const l = leadingAgentMention(t, agents); return l ? <><AgentChip agent={l.agent} /> {l.rest}</> : t })()}</p>
                      {m.attachments && m.attachments.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', justifyContent: 'flex-end' }}>
                          {m.attachments.map((a) => a.kind === 'image' && a.filename ? (
                            <ImageThumb key={a.id} filename={a.filename} name={a.name} />
                          ) : (
                            <span key={a.id} style={chipStyle}>
                              {a.kind === 'note' ? '📝 ' : ''}
                              {a.name}
                              {a.kind === 'note' && a.includeThread ? ` + thread (${a.threadCount ?? ''})` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className={styles.msgActions}>
                      <button
                        type="button"
                        className={styles.msgMoreBtn}
                        onClick={(e) => openMenuFrom(e, i)}
                        aria-haspopup="menu"
                        title="Message actions"
                        aria-label="Message actions"
                      >
                        <MoreHorizontal size={15} />
                      </button>
                      {i === lastUserIndex && i === messages.length - 1 && retryButton(i)}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div
                  key={i}
                  className={styles.msgRow}
                  onContextMenu={(e) => openMenu(e, i)}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.4rem', width: '100%' }}
                >
                  {m.agentRunId && <AgentRunMessage runId={m.agentRunId} />}
                  {m.steps && m.steps.length > 0 && <AgentSteps steps={m.steps} live={!!m.pending} />}
                  {m.agentRunId ? null : m.card?.type === 'analysis' ? (
                    <AnalysisCard result={m.card.result} onOpenNote={onOpenNote} />
                  ) : m.card?.type === 'quiz' ? (
                    <QuizRunner
                      attempt={m.card.attempt}
                      settings={quizSettings}
                      config={config}
                      reason={m.card.reason}
                      vaultId={vaultId}
                      onChange={(next) => {
                        // `activeId` is the chat this card was rendered in. A slow recheck/grade
                        // landing after a chat switch would patch message `i` of the OTHER chat —
                        // drop it (finished quiz threads have no per-conversation patch path).
                        if (getActiveId() !== activeId) return
                        // A scoring event changes total/max — persist immediately;
                        // a plain answer edit only touches responses — debounce.
                        const cur = m.card && m.card.type === 'quiz' ? m.card.attempt : null
                        const scored = !cur || next.total !== cur.total || next.max !== cur.max
                        setMessages((prev) =>
                          prev.map((msg, j) =>
                            j === i && msg.card?.type === 'quiz' ? { ...msg, card: { ...msg.card, attempt: next } } : msg,
                          ),
                        )
                        if (scored) persistNow()
                        else persistSoon()
                      }}
                      onSave={async (finished) => {
                        try {
                          await create(`Quiz — ${finished.scopeLabel || 'Untitled'}`, serializeAttempt(finished), undefined, [], QUIZ_NOTE_KIND)
                          toast.success('Quiz saved as a note.')
                        } catch (err) {
                          log.error('Failed to save quiz note', err)
                          toast.error('Could not save the quiz. Try again.')
                        }
                      }}
                      onIndexNow={() => void onReindexAll(notes)}
                    />
                  ) : m.pending && m.steps?.length && !shownText(m) && !reasoningOf(m) ? null : (
                    // While the agent works with nothing written yet, its steps' "Working…" says so.
                    <div ref={glassCard} className={styles.chatA}>
                      {m.role === 'assistant' && (
                        <ThinkingBlock reasoning={reasoningOf(m)} live={!!m.pending && !shownText(m)} thoughtMs={m.thoughtMs} />
                      )}
                      {shownText(m) ? (
                        <MarkdownLite content={shownText(m)} />
                      ) : m.pending && !reasoningOf(m) ? (
                        <span className={`${styles.spinner} ${styles.liveLabel}`}>Thinking…</span>
                      ) : null}
                    </div>
                  )}
                  {m.agentOffer && !m.pending && !agent && (
                    <button
                      type="button"
                      className={styles.btn}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-xs)' }}
                      onClick={() => {
                        changeAgent(true)
                        toast.info('Edit notes is on. Ask again and it can make the note for you.')
                      }}
                      title="Agent can search your notes and propose new notes and edits for you to approve. Also in More (⋯) → Agent."
                    >
                      <Bot size={15} aria-hidden />
                      Turn on Edit notes
                    </button>
                  )}
                  {!m.pending && !m.agentRunId && (
                  <div className={`${styles.msgActions} ${styles.msgActionsEnd}`}>
                  <button
                    type="button"
                    className={styles.msgMoreBtn}
                    onClick={(e) => openMenuFrom(e, i)}
                    aria-haspopup="menu"
                    title="Message actions"
                    aria-label="Message actions"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                  {lastUserIndex >= 0 && i === lastUserIndex + 1 && retryButton(lastUserIndex)}
                  {m.versions && m.versions.length > 1 && m.versionIndex !== undefined && (
                    <div className={styles.versionSwitch} aria-label="Answer versions">
                      <button
                        onClick={() => switchVersion(i, m.versionIndex! - 1)}
                        disabled={busy || m.versionIndex === 0}
                        title="Previous answer"
                        aria-label="Previous answer"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span>{m.versionIndex + 1} / {m.versions.length}</span>
                      <button
                        onClick={() => switchVersion(i, m.versionIndex! + 1)}
                        disabled={busy || m.versionIndex === m.versions.length - 1}
                        title="Next answer"
                        aria-label="Next answer"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                  </div>
                  )}
                  {m.sources && m.sources.length > 0 && (
                    <div className={styles.sources}>
                      {m.sources.map((s) => (
                        <button key={s.noteId} className={styles.sourceChip} onClick={() => onOpenNote(s.noteId)}>
                          {s.title}
                        </button>
                      ))}
                    </div>
                  )}
                  {(m.webSources?.length || m.citations?.length || m.webNotice) && (
                    <WebReplyFooter
                      sources={m.webSources}
                      citations={m.citations}
                      notice={m.webNotice}
                      onSwitchToAlways={() => { changeAgent(false); setWebMode('always') }}
                    />
                  )}
                  {m.proposals && m.proposals.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className={styles.scopeLabel}>Proposed changes</span>
                        {m.proposals.some((p) => p.kind !== 'agent' && !m.appliedIds?.includes(p.id) && !m.skippedIds?.includes(p.id)) && (
                          <button
                            className={styles.btn}
                            style={{ padding: '0.2rem 0.6rem', fontSize: '0.74rem' }}
                            onClick={() => void applyAllProposals(i)}
                          >
                            Apply all
                          </button>
                        )}
                      </div>
                      {m.proposals.map((p) => (
                        <ProposalCard
                          key={p.id}
                          action={p}
                          applied={!!m.appliedIds?.includes(p.id)}
                          skipped={!!m.skippedIds?.includes(p.id)}
                          onApply={() => applyProposal(i, p)}
                          onSkip={() => skipProposal(i, p.id)}
                          onOpen={p.kind === 'create' ? () => openCreated(p.title || 'Untitled') : undefined}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ),
            )
          )}
        </div>
      </div>
      {farFromEnd && (
        <button ref={glassControl} type="button" className={styles.jumpToEnd} onClick={jumpToEnd} title="Jump to end" aria-label="Jump to end">
          <ArrowDown size={16} aria-hidden />
        </button>
      )}
      </div>

      {error && (
        <p className={styles.error} role="alert" style={{ maxWidth: collapsed ? '920px' : '760px', margin: '0.25rem auto 0', width: '100%', transition: 'max-width var(--dur-base) var(--motion-ease)' }}>
          {error}
        </p>
      )}

      {/* Composer pinned to the bottom */}
      <div style={{ paddingTop: '0.75rem', marginTop: '0.5rem' }}>
        <div style={{ maxWidth: collapsed ? '920px' : '760px', margin: '0 auto', transition: 'max-width var(--dur-base) var(--motion-ease)' }}>
          {replyTo && (
            <div className={styles.replyingTo}>
              <Bot size={13} aria-hidden />
              <span>Replying to {replyTo.agent.name}</span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setDismissedReply(replyTo.runId)}
                title="Talk to Jnana instead"
                aria-label="Talk to Jnana instead"
              >
                <X size={13} aria-hidden />
              </button>
            </div>
          )}
          <ChatComposer
            value={input}
            onChange={setInput}
            onSend={() => void send()}
            onStop={() => {
              const id = getActiveId()
              if (getRuns().some((r) => r.conversationId === id && isRunActive(r.id))) cancelRunsForConversation(id)
              else inflight.get(id)?.controller?.abort()
            }}
            busy={busy}
            attachments={attachments}
            onAttach={handleAttach}
            onRemoveAttachment={removeAttachment}
            onToggleThread={toggleThread}
            notes={notes}
            onAddNote={addNote}
            think={think}
            onThinkChange={setThink}
            canThink={caps.thinking}
            thinkingDetected={thinkingDetected}
            onReasoningChange={changeReasoning}
            deepResearch={deepResearch}
            onDeepResearchChange={setDeepResearch}
            agent={agent}
            onAgentChange={changeAgent}
            webMode={effectiveWeb}
            onWebModeChange={changeWebMode}
            canWebSearch={hasWebSearch(config)}
            vision={caps.vision}
            visionDetected={visionDetected}
            onVisionChange={changeVision}
            model={config.chatModel}
            onPasteFiles={(files) => void addAttachmentsFrom(files, attachmentFromFile)}
            onDropPaths={(paths) => void addAttachmentsFrom(paths, attachmentFromPath)}
            stylePresets={stylePresets}
            skillPresets={skillPresets}
            styleId={styleId}
            onStyleId={setStyleId}
            skillIds={skillIds}
            agents={agents}
            onSkillIds={setSkillIds}
            onPresetsChanged={refreshPresets}
            focus={focus}
            onFocus={updateFocus}
            projectName={activeProject?.name}
            inputRef={composerInputRef}
            chatPresets={config.presets?.chat ?? []}
            activeChatPresetId={config.activePresets?.chat}
            onPickChatPreset={(id) => void switchPreset('chat', id, config)}
            aiLayers={aiLayers}
            convPrompt={convPrompt}
            onConvPrompt={setConvPrompt}
            onConvPromptCommit={commitConvPrompt}
            promptBase={
              config.chatSystemPrompt.trim()
                ? activePreset(config, 'chat')?.name ?? 'chat'
                : config.globalSystemPrompt.trim()
                  ? 'global'
                  : undefined
            }
          />
        </div>
      </div>

      {/* Per-message menu — right-click or the ⋯ button */}
      {msgMenu && (
        <ContextMenu x={msgMenu.x} y={msgMenu.y} items={messageMenuItems(msgMenu.index)} onClose={() => setMsgMenu(null)} />
      )}
      {chatMenu && (
        <ContextMenu
          x={chatMenu.x}
          y={chatMenu.y}
          onClose={() => setChatMenu(null)}
          items={[
            { label: 'Rename', onClick: () => { setChatTitleInput(chatTitle); setIsRenamingChat(true) } },
            {
              label: 'Move to project',
              children: projects.length
                ? projects.map((p) => ({ label: p.name, disabled: p.id === projectId, onClick: () => void handleChangeProject(p.id) }))
                : [{ label: 'No projects yet', disabled: true }],
            },
            ...(activeProject ? [{ label: 'Remove from project', onClick: () => void handleChangeProject(null) }] : []),
            { label: 'Delete chat…', danger: true, separator: true, onClick: () => void handleDeleteChat() },
          ]}
        />
      )}
    </div>
  )
}
