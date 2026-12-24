// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The student pack.

import type { FieldType, NoteTemplate, TemplateField, WorkspaceKind } from './template'

/** Required fields end their type with `*`; `=` gives the default. */
type FieldSpec = [key: string, label: string, type: `${FieldType}${'*' | ''}`, extra?: Partial<TemplateField>]

function pack(
  name: string, id: string, icon: string, description: string, specs: FieldSpec[],
  title: string, headings: string[], kinds: WorkspaceKind[],
): NoteTemplate {
  const fields = specs.map(([key, label, type, extra]): TemplateField => ({
    key, label, type: type.replace('*', '') as FieldType, required: type.endsWith('*'), ...extra,
  }))
  const lines = fields.filter((f) => f.type !== 'file').map((f) => `**${f.label}:** {{${f.key}}}`)
  const sections = headings.map((h, i) => `## ${h}\n${i === 0 ? '\n{{cursor}}' : ''}\n`)
  const files = fields.filter((f) => f.type === 'file').map((f) => `{{${f.key}}}`)
  const body = [...(lines.length ? [lines.join('\n') + '\n'] : []), ...sections, ...files].join('\n')
  return { id: `builtin:${id}`, version: 1, source: 'builtin', name, icon, description, fields, title, body, workspaceKinds: kinds }
}

const today = { default: 'today' }

export const BUILTIN_TEMPLATES: NoteTemplate[] = [
  pack('Lecture', 'lecture', '🎓', 'Notes from one lecture: key ideas, questions and a summary.',
    [['course', 'Course', 'text*'], ['number', 'Number', 'number'], ['on', 'Date', 'date', today], ['topic', 'Topic', 'text']],
    '{{course}} — Lecture {{number}}: {{topic}}', ['Key ideas', 'Notes', 'Questions', 'Summary'], ['course']),
  pack('Assignment', 'assignment', '📝', 'Plan and do one piece of coursework.',
    [['course', 'Course', 'text*'], ['assignment', 'Assignment', 'text*'], ['due', 'Due', 'date']],
    '{{course}} — {{assignment}}', ['What is asked', 'Plan', 'Work', 'Before handing in'], ['course']),
  pack('Exam review', 'exam-review', '🧠', 'Gather what to know before an exam.',
    [['course', 'Course', 'text*'], ['exam_date', 'Exam date', 'date'], ['topics', 'Topics', 'text']],
    '{{course}} — Exam review', ['Topics', 'Must know', 'Weak spots', 'Practice questions'], ['course']),
  pack('Paper', 'paper', '📄', 'Read a paper: claim, method, findings and doubts.',
    [['paper_title', 'Title', 'text*'], ['authors', 'Authors', 'text'], ['year', 'Year', 'number'], ['paper', 'PDF or file', 'file']],
    '{{paper_title}}', ['Main claim', 'Method', 'Findings', 'Doubts', 'Useful quotes'], ['research']),
  pack('Lab report', 'lab-report', '🧪', 'Write up one experiment.',
    [['experiment', 'Experiment', 'text*'], ['on', 'Date', 'date', today], ['partner', 'Partner', 'text']],
    'Lab — {{experiment}}', ['Aim', 'Hypothesis', 'Method', 'Results', 'What went wrong', 'Conclusion'], ['course', 'research']),
  pack('Meeting', 'meeting', '🤝', 'Agenda, decisions and to-dos for a meeting.',
    [['topic', 'Topic', 'text*'], ['on', 'Date', 'date', today], ['people', 'People', 'text']],
    '{{topic}} — {{on}}', ['Agenda', 'Notes', 'Decisions', 'To do'], ['research']),
  pack('Draft', 'draft', '✍️', 'Take a piece of writing from idea to draft.',
    [['working_title', 'Working title', 'text*'], ['kind', 'Kind', 'choice', { options: ['Essay', 'Article', 'Story', 'Other'] }]],
    '{{working_title}}', ['Idea', 'Outline', 'Draft', 'To fix'], ['writing']),
  pack('Daily', 'daily', '📅', 'A note for today.', [],
    '{{date:YYYY-MM-DD}}', ['Today', 'Notes', 'Tomorrow'], ['personal']),
]

/** Templates for this kind of workspace first; otherwise the given order. */
export function orderFor(templates: NoteTemplate[], kind: string | null | undefined): NoteTemplate[] {
  const fits = (t: NoteTemplate) => !!kind && !!t.workspaceKinds?.includes(kind as WorkspaceKind)
  return [...templates.filter(fits), ...templates.filter((t) => !fits(t))]
}
