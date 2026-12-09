// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useSyncExternalStore } from 'react'
import type { AgentRun } from '../core/ai/agent/agents'
import { getRuns, subscribeRuns } from '../core/ai/agent/runManager'

export const useAgentRuns = (): AgentRun[] => useSyncExternalStore(subscribeRuns, getRuns)
