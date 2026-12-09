// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useMemo } from 'react'
import type { Note } from '../../types'
import { isAutoTag } from '../../core/tags'
import { useAiEnabled } from '../../hooks/useAiEnabled'
import { TagSuggestions } from './TagSuggestions'
import { LinkSuggestions } from './LinkSuggestions'
import styles from './Suggestions.module.css'

interface Props {
  /** The note (or live draft) the suggestions are about. */
  note: Note
  /** All notes — source of the tag vocabulary and link-retrieval candidates. */
  allNotes: Note[]
  /** User tags already on the note (so they aren't re-suggested). */
  currentTags: string[]
  /** Apply a tag; omit to hide tag suggestions. */
  onAddTag?: (tag: string) => void
  /** Add a `[[wikilink]]`; omit to hide link suggestions. */
  onAddLink?: (title: string) => void
}

/**
 * The AI tag + link suggestion pair, shared by every composer and the note
 * modal — two icon buttons on one line, each opening a checkbox dropdown (see
 * SuggestionMenu). Computes the tag vocabulary once; each button renders only if
 * its handler is provided — and neither renders while AI is off (both need a
 * model; this is the one gate for every composer, the modal and the rail).
 */
export function ComposerSuggestions({ note, allNotes, currentTags, onAddTag, onAddLink }: Props) {
  const vocabulary = useMemo(
    () => [...new Set(allNotes.flatMap((n) => n.tags).filter((t) => !isAutoTag(t)))],
    [allNotes],
  )

  const aiEnabled = useAiEnabled()

  if (!aiEnabled || (!onAddTag && !onAddLink)) return null

  return (
    <div className={styles.row}>
      {onAddTag && (
        <TagSuggestions note={note} vocabulary={vocabulary} currentTags={currentTags} onAccept={onAddTag} />
      )}
      {onAddLink && <LinkSuggestions note={note} allNotes={allNotes} onAddLink={onAddLink} />}
    </div>
  )
}
