// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

export interface Note {
  id: string
  title: string
  content: string
  tags: string[]
  createdAt: number
  updatedAt: number
  /** Virtual folder this note lives in (single-parent); `null`/absent = unfiled
   *  (but still in a vault). Changed only via `setNoteFolder`. */
  folderId?: string | null
  /** The vault this note belongs to (Obsidian-style, exactly one). */
  vaultId?: string | null
  /** Registered note-type id (v17); absent/`null` = plain markdown (the default).
   *  A plugin supplies a custom view/editor for its `kind` via `registerNoteType`.
   *  Fixed at creation — a plain save never changes it. */
  kind?: string | null
}

/** A node in a vault's virtual folder tree. Folders are SQLite rows, not real
 *  directories. `parentId === null` = top level within its vault. */
export interface Folder {
  id: string
  parentId: string | null
  name: string
  /** Manual sort order within a parent. */
  position: number
  /** The vault this folder belongs to. */
  vaultId: string
  createdAt: number
  updatedAt: number
  /** Set on agent review folders: when the staged notes auto-expire (ms epoch). */
  reviewExpiresAt?: number | null
  /** The agent run that produced this review folder. */
  agentRunId?: string | null
}

/** An Obsidian-style vault — the top-level container. Each note and folder
 *  belongs to exactly one; the file explorer shows one active vault at a time. */
export interface Vault {
  id: string
  name: string
  position: number
  createdAt: number
  updatedAt: number
}

/** Stable id of the always-present default vault (seeded in migrate_v14). */
export const DEFAULT_VAULT_ID = 'vault-default'

export interface Link {
  fromId: string
  toId: string
}

/** A named group that organizes notes without a separate vault. Many-to-many:
 *  a note can belong to several workspaces; removing it only drops the link. */
export interface Workspace {
  id: string
  name: string
  /** Emoji icon. */
  icon: string
  /** Hex color; when absent the UI derives one from the id. */
  color?: string
  description: string
  /** The vault this workspace belongs to (Obsidian-style, exactly one). */
  vaultId: string
  createdAt: number
  updatedAt: number
  /** When it was archived (ms epoch); null/absent = active. */
  archivedAt?: number | null
  /** The workspace template it was made from (e.g. 'course'); set on create only. */
  template?: string | null
}

/** A note's membership in a workspace, with the per-workspace pin flag. */
export interface WorkspaceNote {
  noteId: string
  pinned: boolean
}

/** A persisted AI-chat conversation (history). `messages`/`scope` are JSON strings. */
export interface StoredConversation {
  id: string
  /** "focused" | "chat" */
  mode: string
  title: string
  messages: string
  scope: string | null
  /** Owning project (AI Chat), or null. */
  projectId: string | null
  /** The vault this conversation belongs to (Obsidian-style, exactly one). */
  vaultId: string
  createdAt: number
  updatedAt: number
  /** Adaptive Rules selected for this conversation (session-scoped). */
  ruleIds?: string[]
  /** Per-conversation system prompt (appended to the global/chat one). */
  systemPrompt?: string | null
  /** Where a named-agent chat was started (read from the DB; never written by saves). */
  agentSource?: AgentSource | null
  agentSourceRef?: string | null
}

/** Lightweight conversation summary for the history list. */
/** Where a chat's named-agent run was started from. */
export type AgentSource = 'chat' | 'note' | 'folder' | 'dashboard' | 'trigger'

export interface ConversationMeta {
  id: string
  mode: string
  title: string
  projectId: string | null
  updatedAt: number
  agentId?: string | null
  agentSource?: AgentSource | null
  agentSourceRef?: string | null
}

/** An AI Project: custom instructions + a knowledge base that grounds its chats. */
export interface AiProject {
  id: string
  name: string
  description: string
  instructions: string
  createdAt: number
  updatedAt: number
  /** Optional dashboard color (hex). When absent, the UI derives one from the id. */
  color?: string
  /** The vault this project belongs to (Obsidian-style, exactly one). */
  vaultId: string
}

/** One knowledge item attached to a project. */
export interface ProjectKnowledge {
  id: string
  projectId: string
  /** "note" | "file" */
  kind: 'note' | 'file'
  /** note id, or asset filename */
  refId: string
  label: string
  createdAt: number
}

/** A reusable AI preset: a response Style or a Skill. Both augment the system prompt. */
export type PresetKind = 'style' | 'skill'

export interface AiPreset {
  id: string
  kind: PresetKind
  name: string
  description: string
  /** The instruction text prepended to the system prompt when selected. */
  body: string
  /** Skills only: ids of the agents this skill may start. */
  agents?: string[]
  createdAt: number
  updatedAt: number
}

/** A user-authored Adaptive Rule: a short instruction re-injected to keep long chats on track. */
export interface AiRule {
  id: string
  vaultId: string
  name: string
  text: string
  critical: boolean
  createdAt: number
}

export interface MediaRef {
  id: string
  noteId: string
  mediaType: 'pdf' | 'video' | 'youtube' | 'audio' | 'image' | 'document'
  path: string
  meta: VideoMeta | PdfMeta | AudioMeta | {}
}

export interface VideoMeta {
  timestamps: TimestampEntry[]
}

export interface TimestampEntry {
  time: number
  noteText: string
}

export interface PdfMeta {
  annotations: PdfAnnotation[]
}

export interface PdfAnnotation {
  page: number
  rect: [number, number, number, number]
  text: string
}

export interface AudioMeta {
  transcript?: string
  markers: AudioMarker[]
}

export interface AudioMarker {
  time: number
  noteText: string
}


export interface Annotation {
  id: string
  noteId: string
  mediaId: string
  /** "video_timestamp" | "pdf_highlight" | "audio_marker" */
  kind: string
  /** JSON string — parsed by the UI based on kind */
  position: string
  content: string
  createdAt: number
}

// ─── AI / RAG layer ─────────────────────────────────────

/** Which family of API the provider speaks. */
export type AiProviderKind = 'openai' | 'ollama'

/** Web search backend used by Web quizzes and answer rechecks. */
export type WebSearchProviderKind = 'brave' | 'tavily' | 'searxng' | 'ollama' | 'exa'

/** Transcription backend: OpenAI cloud, or a local OpenAI-compatible Whisper server. */
export type TranscriptionProviderKind = 'openai' | 'local'

/**
 * User-configurable AI settings. Persisted on the Rust side (ai_config.json
 * in the app data dir) so API keys never live in browser-reachable storage.
 *
 * Chat and embeddings are configured independently so you can, e.g., run a
 * local embedding model (Ollama) while using an online chat API. Keys are
 * write-only: always empty when loaded; saving an empty string keeps the
 * stored key unless that provider's baseUrl/provider changed (then it's
 * dropped so it can't be redirected to a host it wasn't entered for).
 */
export interface AiConfig {
  enabled: boolean
  /** Re-embed notes automatically on save when true. */
  autoIndex: boolean

  // ── Chat (LLM) provider ──
  chatProvider: AiProviderKind
  chatBaseUrl: string
  chatApiKey: string
  hasChatApiKey?: boolean
  chatModel: string

  // ── Embedding provider (independent of chat) ──
  embeddingProvider: AiProviderKind
  embeddingBaseUrl: string
  embeddingApiKey: string
  hasEmbeddingApiKey?: boolean
  embeddingModel: string

  // ── Transcription (configured separately too) ──
  transcriptionProvider: TranscriptionProviderKind
  transcriptionBaseUrl: string
  /** Write-only, same rules as apiKey. Empty for local servers. */
  transcriptionApiKey: string
  transcriptionModel: string
  /** Whether a transcription key is currently saved Rust-side. */
  hasTranscriptionApiKey?: boolean
  /** Auto-transcribe audio when recorded/imported, inserting the text into the note. */
  transcribeOnRecord: boolean

  // ── Deep research (its own endpoint; optional) ──
  // When deepResearchModel is set, the AI-Chat "Deep research" toggle routes
  // requests here; otherwise it falls back to a system-prompt directive.
  deepResearchProvider: AiProviderKind
  deepResearchBaseUrl: string
  /** Write-only, same rules as the other keys. */
  deepResearchApiKey: string
  deepResearchModel: string
  hasDeepResearchApiKey?: boolean

  // ── Web search (Web quizzes / rechecks) ──
  webSearchProvider: WebSearchProviderKind
  /** SearXNG instance URL; unused for brave/tavily. */
  webSearchBaseUrl: string
  /** Write-only, same rules as the other keys. */
  webSearchApiKey: string
  hasWebSearchApiKey?: boolean

  // ── System prompts & provider presets ──
  /** AI-Chat instructions; they lead the send and override the global prompt. The conversation prompt is appended. */
  chatSystemPrompt: string
  /** Fallback chat/agent instructions when no chat prompt is set. Focused actions (Analyze/Ask/Quiz) never get any prompt. */
  globalSystemPrompt: string
  /** Section → id of the preset last applied (read-only; changed via preset commands). */
  activePresets: Partial<Record<AiSection, string>>
  /** Saved presets per section (read-only; never carries keys). */
  presets: Record<AiSection, AiPresetView[]>
}

export type AiSection = 'chat' | 'embedding' | 'transcription' | 'deepResearch' | 'webSearch'

export interface AiPresetView {
  id: string
  name: string
  provider: string
  baseUrl: string
  model: string
  systemPrompt: string
  hasApiKey: boolean
}

/** A single embeddable slice of a note. */
export interface NoteChunk {
  chunkIndex: number
  chunkText: string
}

/** A chunk plus its embedding vector, ready to persist. */
export interface EmbeddedChunk extends NoteChunk {
  vector: number[]
}

/** One semantic-search match returned from the Rust vector store. */
export interface RetrievalHit {
  noteId: string
  chunkIndex: number
  chunkText: string
  score: number
}

export interface IndexStats {
  chunkCount: number
  indexedNoteCount: number
}

/** When a note was last embedded (latest chunk `created_at`, ms). */
export interface IndexTime {
  noteId: string
  indexedAt: number
}

/** A recently-imported media file (for the dashboard's Recent Imports). */
export interface RecentMedia {
  filename: string
  mediaType: string
  noteId: string
  noteTitle: string
  createdAt: number
}

/** A note's reading progress (0..1) — drives the dashboard's Continue Learning. */
export interface NoteProgress {
  noteId: string
  progress: number
  updatedAt: number
}

/** An AI-suggested tag for a note. `isNew` = not already in the user's vocabulary. */
export interface TagSuggestion {
  tag: string
  reason: string
  isNew: boolean
}

/** An AI-suggested wikilink to a related note, with the matching passage as evidence. */
export interface LinkSuggestion {
  noteId: string
  title: string
  evidence: string
  score: number
}

/** How a quiz question is answered. */
export type QuizFormat = 'mcq' | 'mcma' | 'descriptive'

/** Requested cognitive difficulty for generated questions. */
export type QuizDifficulty = 'easy' | 'medium' | 'hard' | 'mix'

/** How a multiple-answer question is scored. */
export type McmaRule = 'allOrNothing' | 'partial' | 'proportional'

/** A single quiz question generated from the user's notes. */
export interface QuizQuestion {
  /** recall | application | compare — a hint at the question's cognitive type. */
  kind: string
  /** How it is answered. Questions parsed without one default to 'descriptive'. */
  format: QuizFormat
  question: string
  /** Answer choices — mcq/mcma only. */
  options?: string[]
  /** Indices into `options` that are correct — one for mcq, two or more for mcma. */
  correct?: number[]
  /** Reference answer: shown on reveal, and given to the descriptive grader. */
  answer: string
  explanation: string
  /** Marks this question is worth, frozen in from settings at generation time. */
  marks: number
  /** Web quizzes: the page passage this question was drawn from. */
  source?: QuizSourceRef
  /** The recheck rewrote this question's answer. */
  corrected?: boolean
}

/** Where a web-sourced question came from. */
export interface QuizSourceRef { url: string; title: string; quote: string }

/** Where a quiz's questions were drawn from. */
export type QuizOrigin = 'notes' | 'web' | 'ai'

/** Outcome of re-checking one answer against its source. */
export interface RecheckRecord {
  outcome: 'confirmed' | 'unclear' | 'corrected'
  evidence?: QuizSourceRef
  reason?: string
}

/** User-tunable quiz behaviour, persisted in localStorage (no DB row). */
export interface QuizSettings {
  /** How many questions to request. */
  count: number
  /** Which formats the generator may produce. */
  formats: Record<QuizFormat, boolean>
  /** Marks a question of each format is worth. */
  weights: Record<QuizFormat, number>
  /** Deduct marks for a wrong answer. */
  negativeMarking: boolean
  /** Penalty as a fraction of the question's marks (0.25 = a quarter). */
  negativeFraction: number
  mcmaRule: McmaRule
  /** Grade each question as it is answered, or all of them at submit. */
  feedback: 'immediate' | 'end'
  /** 'retrieval' = semantic search over the index; 'raw' = feed scoped notes directly. */
  source: 'retrieval' | 'raw'
  difficulty: QuizDifficulty
  /** Verify generated questions before showing them. */
  verify: boolean
}

/** The settings that decide how an attempt is marked — frozen into it at generation. */
export type QuizScoring = Pick<QuizSettings, 'negativeMarking' | 'negativeFraction' | 'mcmaRule' | 'feedback'>

/** One taken (or in-progress) quiz. Serialized into a kind='quiz' note on save. */
export interface QuizAttempt {
  questions: QuizQuestion[]
  /** Per question: selected option indices (mcq/mcma) or typed text (descriptive). */
  responses: (number[] | string)[]
  /** Per question: marks awarded, or null when unanswered/ungraded. */
  marks: (number | null)[]
  /** Per question: the descriptive grader's one-line justification ('' otherwise). */
  feedback: string[]
  /** Sum of non-null `marks`. */
  total: number
  /** Sum of `marks` for questions that were actually graded. */
  max: number
  /** Human label for the scope the quiz came from, e.g. 'Topic: neural networks'. */
  scopeLabel: string
  takenAt: number
  /** How this attempt is marked, so changing settings later can't re-mark it.
   *  Absent on attempts made before it was recorded — those use current settings. */
  scoring?: QuizScoring
  origin?: QuizOrigin
  sources?: { url: string; title: string }[]
  verified?: 'yes' | 'failed' | 'off'
  dropped?: number
  failedPages?: number
  /** Per question: the user disputed it — excluded from total and max. */
  disputed?: boolean[]
  rechecks?: (RecheckRecord | null)[]
}

/** The provenance fields of an attempt, carried from generation. */
export type AttemptMeta = Pick<QuizAttempt, 'origin' | 'sources' | 'verified' | 'dropped' | 'failedPages'>

/** Why a quiz came back empty. 'empty-index' = retrieval found nothing (offer to
 *  index); 'empty-scope' = no notes in scope; 'off-topic' = the notes found don't
 *  cover the requested topic. */
export type QuizEmptyReason =
  | 'empty-index' | 'empty-scope' | 'off-topic'
  | 'nothing-verified' | 'no-pages' | 'no-search' | 'unknown-topic'

/** Result of a generation attempt — `reason` explains an empty question list. */
export interface QuizGeneration {
  questions: QuizQuestion[]
  reason?: QuizEmptyReason
  meta?: AttemptMeta
}

/** A source note the analyzer actually drew from (grounding, not hallucinated). */
export interface SourceNote {
  noteId: string
  title: string
}

/**
 * Structured output from the Thread/Day analyzer. Deliberately not free prose:
 * the UI renders each field as its own section, and `sourceNotes` is computed
 * from the retrieved notes (never from the model) so every analysis is grounded.
 */
export interface AnalysisResult {
  summary: string
  keyConcepts: string[]
  openQuestions: string[]
  weakSpots: string[]
  sourceNotes: SourceNote[]
}

/**
 * What to analyze: a topic (semantic), a time window (e.g. yesterday), or a
 * specific note — which also pulls in the notes it links to (its thread).
 */
export type AnalyzeInput =
  | { mode: 'topic'; query: string }
  | { mode: 'window'; since: number; until: number; label: string }
  | { mode: 'note'; noteIds: string[] }

/**
 * The provider abstraction the rest of the AI layer codes against.
 * Concrete adapters (OpenAI-compatible, Ollama) implement it so features
 * never depend on a specific vendor.
 */
export interface AiProvider {
  readonly kind: AiProviderKind
  readonly embeddingModel: string
  /** Embed a batch of texts into vectors (one vector per input, same order). */
  embed(texts: string[]): Promise<number[][]>
  /** Generate a completion for a prompt. */
  complete(prompt: string, opts?: { system?: string; temperature?: number }): Promise<string>
}

export interface Plugin {
  id: string
  name: string
  version: string
  /** Called once at load with a context (event bus + scoped storage + scoped notes
   *  API + `registerNoteType` + `ui`). A worker plugin gets the same shape across
   *  postMessage, minus the rendering hooks — see `core/plugins/workerHost.ts`. */
  init?: (ctx: import('../lib/pluginApi').PluginContext) => void | Promise<void>
  /** Called before the plugin is unregistered. */
  destroy?: () => void
}

// ─── Theme Studio ──────────────────────────────────────────────────────────

/** "dark" | "light" — drives which direction derived tokens lighten/darken. */
export type ThemeBase = 'dark' | 'light'

export type ThemeDensity = 'compact' | 'cozy' | 'comfortable'
export type GlassLevel = 'off' | 'floating' | 'blurlass' | 'overklass'

/** Stored CSS custom-property overrides, written onto the root element. */
export interface ThemeTokens {
  '--bg': string
  '--surface': string
  '--surface-2': string
  '--surface-3': string
  '--border': string
  '--border-hover': string
  '--accent': string
  '--text-1': string
  '--text-2': string
  '--text-3': string
  '--danger': string
  '--success': string
  '--warning': string
  '--star': string
  '--radius-sm': string
  '--radius-md': string
  '--radius-lg': string
  '--motion-scale': string
  '--motion-duration-fast': string
  '--motion-duration-base': string
  '--motion-duration-slow': string
  '--motion-ease': string
  /** 0.2–1: how much of the surface colour glass keeps. */
  '--glass-tint': string
}

/** Font role → font catalog id. Stored for forward-compat; not yet applied. */
export interface ThemeFonts {
  body: string
  mono: string
  reading: string
}

/**
 * A user-chosen background image. The file is **copied into the app's assets
 * directory** when picked, so the wallpaper survives the original being moved or
 * deleted, and it is served over `jnana-asset://` — never a remote URL, which
 * would make every paint an outbound request.
 */
export interface ThemeWallpaper {
  /** Filename in the assets dir (what `import_file` returned). */
  asset: string
  /** How the image fills the window. */
  fit?: 'cover' | 'contain' | 'tile'
  /** 0–1. Blend toward the theme's `--bg`; this is what keeps text readable
   *  over a busy photo, so it defaults to a real amount rather than 0. */
  dim?: number
  /** Blur radius in px (0–40). Also a readability control. */
  blur?: number
}

/**
 * The canonical theme object — built-in presets, saved custom themes, and the
 * active theme all share this shape. `presetId` is cleared (null) the moment
 * any token is hand-edited, so the UI can tell "this preset" from "custom".
 */
export interface Theme {
  name: string
  presetId: string | null
  base: ThemeBase
  tokens: ThemeTokens
  fonts: ThemeFonts
  density: ThemeDensity
  readingScale: number
  /** Glass surfaces. Absent on every preset — i.e. off by default. */
  glass?: Exclude<GlassLevel, 'off'>
  /** Read-only: the on/off switch of older themes. Read it through `glassLevel`. */
  glassEffects?: boolean
  /** A background image the user picked. Absent on every preset. When set it
   *  takes precedence over a plugin's backdrop — the user's own choice wins. */
  wallpaper?: ThemeWallpaper | null
}

/** A saved theme row (built-in preset or user-saved custom theme). */
export interface SavedTheme {
  id: string
  name: string
  theme: Theme
  isBuiltin: boolean
  createdAt: number
}