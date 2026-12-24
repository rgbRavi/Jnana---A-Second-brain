// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useSyncExternalStore } from 'react'
import { getAgents, subscribeAgents } from '../core/ai/agent/agentStore'
import type { AgentDefinition } from '../core/ai/agent/agents'

export const useAgents = (): AgentDefinition[] => useSyncExternalStore(subscribeAgents, getAgents)
