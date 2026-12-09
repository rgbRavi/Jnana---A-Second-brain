// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { invoke } from '../ipc'
import { eventBus } from '../../lib/eventBus'
import type { AiConfig, AiProviderKind, TranscriptionProviderKind, WebSearchProviderKind } from '../../types'

/** Pre-Rust-storage location of the config; cleared on load. */
const LEGACY_STORAGE_KEY = 'jnana.ai.config'

/** Per-provider chat defaults — swapped in when the chat provider changes. */
const CHAT_DEFAULTS: Record<AiProviderKind, Pick<AiConfig, 'chatBaseUrl' | 'chatModel'>> = {
  openai: { chatBaseUrl: 'https://api.openai.com/v1', chatModel: 'gpt-4o-mini' },
  ollama: { chatBaseUrl: 'http://localhost:11434', chatModel: 'llama3.1' },
}

/** Per-provider embedding defaults — independent of chat. */
const EMBED_DEFAULTS: Record<AiProviderKind, Pick<AiConfig, 'embeddingBaseUrl' | 'embeddingModel'>> = {
  openai: { embeddingBaseUrl: 'https://api.openai.com/v1', embeddingModel: 'text-embedding-3-small' },
  ollama: { embeddingBaseUrl: 'http://localhost:11434', embeddingModel: 'nomic-embed-text' },
}

/**
 * Transcription backend defaults. "openai" is the cloud Whisper API; "local"
 * points at an OpenAI-compatible local Whisper server (e.g. speaches /
 * faster-whisper-server), the STT equivalent of running Ollama for chat.
 */
const TRANSCRIPTION_DEFAULTS: Record<
  TranscriptionProviderKind,
  Pick<AiConfig, 'transcriptionBaseUrl' | 'transcriptionModel'>
> = {
  openai: { transcriptionBaseUrl: 'https://api.openai.com/v1', transcriptionModel: 'whisper-1' },
  local: { transcriptionBaseUrl: 'http://localhost:8000/v1', transcriptionModel: 'Systran/faster-whisper-small' },
}

/** Per-provider deep-research defaults (base URL only; model is left blank so
 *  the endpoint stays opt-in — the toggle falls back to a system prompt until a
 *  model is set). */
const DEEP_RESEARCH_DEFAULTS: Record<AiProviderKind, Pick<AiConfig, 'deepResearchBaseUrl'>> = {
  openai: { deepResearchBaseUrl: 'https://api.openai.com/v1' },
  ollama: { deepResearchBaseUrl: 'http://localhost:11434' },
}

export function defaultConfig(): AiConfig {
  return {
    enabled: false,
    autoIndex: true,
    chatProvider: 'ollama',
    chatApiKey: '',
    hasChatApiKey: false,
    ...CHAT_DEFAULTS.ollama,
    embeddingProvider: 'ollama',
    embeddingApiKey: '',
    hasEmbeddingApiKey: false,
    ...EMBED_DEFAULTS.ollama,
    transcriptionProvider: 'openai',
    transcriptionApiKey: '',
    hasTranscriptionApiKey: false,
    transcribeOnRecord: false,
    ...TRANSCRIPTION_DEFAULTS.openai,
    deepResearchProvider: 'openai',
    deepResearchApiKey: '',
    hasDeepResearchApiKey: false,
    deepResearchModel: '',
    ...DEEP_RESEARCH_DEFAULTS.openai,
    webSearchProvider: 'brave',
    webSearchBaseUrl: '',
    webSearchApiKey: '',
    chatSystemPrompt: '',
    globalSystemPrompt: '',
    activePresets: {},
    presets: { chat: [], embedding: [], transcription: [], deepResearch: [], webSearch: [] },
  }
}

/** Defaults for a freshly-selected chat provider. */
export function withChatProviderDefaults(config: AiConfig, provider: AiProviderKind): AiConfig {
  return { ...config, chatProvider: provider, ...CHAT_DEFAULTS[provider] }
}

/** Defaults for a freshly-selected embedding provider. */
export function withEmbeddingProviderDefaults(config: AiConfig, provider: AiProviderKind): AiConfig {
  return { ...config, embeddingProvider: provider, ...EMBED_DEFAULTS[provider] }
}

/** Defaults for a freshly-selected transcription provider. */
export function withTranscriptionProviderDefaults(
  config: AiConfig,
  provider: TranscriptionProviderKind,
): AiConfig {
  return { ...config, transcriptionProvider: provider, ...TRANSCRIPTION_DEFAULTS[provider] }
}

/** Defaults for a freshly-selected deep-research provider. */
export function withDeepResearchProviderDefaults(config: AiConfig, provider: AiProviderKind): AiConfig {
  return { ...config, deepResearchProvider: provider, ...DEEP_RESEARCH_DEFAULTS[provider] }
}

/** Whether a dedicated deep-research endpoint is configured (a model is set). */
export function hasDeepResearchEndpoint(config: AiConfig): boolean {
  return config.deepResearchModel.trim() !== '' && config.deepResearchBaseUrl.trim() !== ''
}

/** Whether web search is usable: a saved key (brave/tavily) or a base URL (searxng). */
export function hasWebSearch(config: AiConfig): boolean {
  return config.webSearchProvider === 'searxng'
    ? config.webSearchBaseUrl.trim() !== ''
    : !!config.hasWebSearchApiKey
}

/** Whether transcription is set up: AI on, and a saved key or a server other than
 *  OpenAI's. Says nothing about whether that server is running. */
export function hasTranscription(config: AiConfig): boolean {
  const url = config.transcriptionBaseUrl.trim()
  const ownServer = url !== '' && url !== TRANSCRIPTION_DEFAULTS.openai.transcriptionBaseUrl
  return config.enabled && (ownServer || !!config.hasTranscriptionApiKey)
}

/** Old localStorage config (incl. keys) is obsolete — the Rust store + its
 * file migration own the config now; just clear the stale browser copy. */
function clearLegacyConfig(): void {
  if (localStorage.getItem(LEGACY_STORAGE_KEY)) localStorage.removeItem(LEGACY_STORAGE_KEY)
}

const asKind = (v: unknown): AiProviderKind => (v === 'openai' ? 'openai' : 'ollama')

const OTHER_WEB_SEARCH_PROVIDERS: readonly WebSearchProviderKind[] = ['tavily', 'searxng', 'ollama', 'exa']

/**
 * Config is persisted on the Rust side (`ai_config.json`). API keys are
 * write-only: they come back empty, with `has*ApiKey` reporting whether one is
 * saved.
 */
/** Map a config payload from Rust to a full `AiConfig` (defaults, coercions, keys blanked). */
export function fromStoredConfig(stored: Partial<AiConfig>): AiConfig {
  const d = defaultConfig()
  // Nothing configured: all-empty base URLs. Only truly fresh when no presets/prompts exist either.
  if (!stored.chatBaseUrl && !stored.embeddingBaseUrl) {
    const hasPresets = Object.values(stored.presets ?? {}).some((l) => l?.length)
    if (!hasPresets && !stored.chatSystemPrompt && !stored.globalSystemPrompt) return d
    // Otherwise keep the user's presets/prompts but never show '' where a default applies.
    const chat = CHAT_DEFAULTS[asKind(stored.chatProvider)]
    const embed = EMBED_DEFAULTS[asKind(stored.embeddingProvider)]
    const tx = TRANSCRIPTION_DEFAULTS[stored.transcriptionProvider === 'local' ? 'local' : 'openai']
    const dr = DEEP_RESEARCH_DEFAULTS[asKind(stored.deepResearchProvider)]
    stored = {
      ...stored,
      chatBaseUrl: stored.chatBaseUrl || chat.chatBaseUrl,
      chatModel: stored.chatModel || chat.chatModel,
      embeddingBaseUrl: stored.embeddingBaseUrl || embed.embeddingBaseUrl,
      embeddingModel: stored.embeddingModel || embed.embeddingModel,
      transcriptionBaseUrl: stored.transcriptionBaseUrl || tx.transcriptionBaseUrl,
      transcriptionModel: stored.transcriptionModel || tx.transcriptionModel,
      deepResearchBaseUrl: stored.deepResearchBaseUrl || dr.deepResearchBaseUrl,
    }
  }
  return {
    ...d,
    ...stored,
    presets: { ...d.presets, ...stored.presets },
    activePresets: stored.activePresets ?? {},
    chatSystemPrompt: stored.chatSystemPrompt ?? '',
    globalSystemPrompt: stored.globalSystemPrompt ?? '',
    chatProvider: asKind(stored.chatProvider),
    embeddingProvider: asKind(stored.embeddingProvider),
    transcriptionProvider: stored.transcriptionProvider === 'local' ? 'local' : 'openai',
    deepResearchProvider: asKind(stored.deepResearchProvider),
    webSearchProvider: OTHER_WEB_SEARCH_PROVIDERS.includes(stored.webSearchProvider as WebSearchProviderKind)
      ? (stored.webSearchProvider as WebSearchProviderKind)
      : 'brave',
    // Keys are write-only — always blank on load.
    chatApiKey: '',
    embeddingApiKey: '',
    transcriptionApiKey: '',
    deepResearchApiKey: '',
    webSearchApiKey: '',
  }
}

export async function loadAiConfig(): Promise<AiConfig> {
  clearLegacyConfig()
  return fromStoredConfig(await invoke<Partial<AiConfig>>('get_ai_config'))
}

// The most recent save, so anything that reads the Rust-side config (a
// connection test right after a Base URL blur) can wait for it to land first.
let lastSave: Promise<void> = Promise.resolve()

export async function saveAiConfig(config: AiConfig): Promise<void> {
  const p = invoke<void>('set_ai_config', { config })
  lastSave = p.then(
    () => undefined,
    () => undefined,
  )
  await p
}

/** Resolves once every save started so far has settled (success or failure). */
export function aiConfigSettled(): Promise<void> {
  return lastSave
}

export type KeyTarget = 'chat' | 'embedding' | 'transcription' | 'deepResearch' | 'webSearch'

/** Delete the saved API key for one section (Rust blanks it), then tell every `useRag` copy to reload. */
export async function clearAiKey(target: KeyTarget): Promise<void> {
  await invoke('clear_ai_key', { target })
  eventBus.emit('ai:configChanged', undefined)
}
