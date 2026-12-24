// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useSyncExternalStore } from 'react'
import { getUserTools, subscribeUserTools, type UserToolInfo } from '../core/ai/agent/userTools'

export const useUserTools = (): UserToolInfo[] => useSyncExternalStore(subscribeUserTools, getUserTools)
