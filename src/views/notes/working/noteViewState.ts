// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { EditorViewState } from '../../../ui/editor/LiveEditor'

/** Caret + scroll per note, so a tab switch (which unmounts the CM6 view) keeps your place. */
export const viewStateByNote = new Map<string, EditorViewState>()
