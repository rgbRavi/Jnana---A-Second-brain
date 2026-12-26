// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Template actions from the picker and a note's menu.

import { getAgents } from '../../core/ai/agent/agentStore'
import { getNote } from '../../core/notes'
import { saveTextFile } from '../../core/saveCsv'
import { escapePlaceholders } from '../../core/templates/render'
import { exportTemplateFile, LIMITS, parseTemplateFile, type NoteTemplate } from '../../core/templates/template'
import { deleteTemplate, isChanged, saveTemplate } from '../../core/templates/templateStore'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { openTemplates } from './templateUiStore'

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'note'

export async function exportTemplate(t: NoteTemplate): Promise<void> {
  try {
    await saveTextFile(`${slug(t.name)}.template.json`, exportTemplateFile(t), {
      title: 'Export template', filterName: 'Template', extensions: ['json'],
    })
  } catch {
    toast.error("Couldn't export the template.")
  }
}

export async function importTemplate(file: File): Promise<void> {
  let result
  try {
    result = parseTemplateFile(await file.text())
  } catch {
    return void toast.error("Couldn't read that file.")
  }
  if (!result.ok) return void toast.error(result.errors.join(' '))
  openTemplates({ view: 'edit', template: result.template })
}

export async function duplicateTemplate(t: NoteTemplate): Promise<void> {
  try {
    await saveTemplate({ ...t, id: '', source: 'user', name: `${t.name} (copy)`.slice(0, LIMITS.name) })
  } catch {
    toast.error("Couldn't duplicate the template.")
  }
}

/** Deletes the user's template, or puts a changed built-in back. Asks first. */
export async function removeTemplate(t: NoteTemplate): Promise<void> {
  const reset = isChanged(t.id)
  const agents = reset ? [] : getAgents().filter((a) => a.template === t.id && a.tools.includes('create_note'))
  const warning = agents.length ? ` Agents that write with it will stop working until you pick another: ${agents.map((a) => a.name).join(', ')}.` : ''
  const ok = await showConfirmDialog({
    title: reset ? 'Reset to default' : 'Delete template',
    message: reset
      ? `Put ${t.name} back to how it came? Your changes to it will be lost.`
      : `Delete ${t.name}? Notes made from it stay as they are.${warning}`,
    confirmLabel: reset ? 'Reset' : 'Delete',
    danger: true,
  })
  if (!ok) return
  try {
    await deleteTemplate(t.id)
  } catch {
    toast.error(reset ? "Couldn't reset the template." : "Couldn't delete the template.")
  }
}

export async function templateFromNote(noteId: string): Promise<void> {
  try {
    const note = await getNote(noteId)
    if (note.kind) return void toast.error('Only text notes can become templates.')
    openTemplates({
      view: 'edit',
      template: {
        id: '',
        version: 1,
        source: 'user',
        name: note.title.slice(0, LIMITS.name),
        icon: '📄',
        description: '',
        fields: [],
        title: escapePlaceholders(note.title),
        body: escapePlaceholders(note.content),
      },
    })
  } catch {
    toast.error("Couldn't read the note.")
  }
}
