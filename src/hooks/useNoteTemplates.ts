// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useSyncExternalStore } from 'react'
import { getTemplates, subscribeTemplates } from '../core/templates/templateStore'
import type { NoteTemplate } from '../core/templates/template'

export const useNoteTemplates = (): NoteTemplate[] => useSyncExternalStore(subscribeTemplates, getTemplates)
