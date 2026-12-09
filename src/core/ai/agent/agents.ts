// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Types for custom agents and their background runs (design:
// docs/superpowers/specs/2026-12-08-custom-agents-design.md).

import type { AgentMessage } from '../provider'

export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted'

export interface RunStep {
  tool: string
  thought: string
  at: number
}

export interface AgentRun {
  id: string
  agentId: string
  vaultId: string
  prompt: string
  status: RunStatus
  steps: RunStep[]
  transcript: AgentMessage[]
  answer: string
  error: string | null
  reviewFolderId: string | null
  stepCount: number
  noteCount: number
  createdAt: number
  updatedAt: number
}

export interface AgentDefinition {
  id: string
  version: 1
  source: 'builtin' | 'user' | `plugin:${string}`
  name: string
  /** lucide icon name */
  icon: string
  description: string
  /** The agent's system instructions. */
  instructions: string
  /** Tool names it may call. */
  tools: string[]
  /** Whether a run needs a folder/note scope. */
  scope: 'none' | 'optional' | 'required'
  output: 'answer' | 'notes' | 'changes' | 'files'
  runs: ('chat' | 'background')[]
  limits: { maxSteps: number; maxNotes?: number }
  model?: string
  template?: string
}
