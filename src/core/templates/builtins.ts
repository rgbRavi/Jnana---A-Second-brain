// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The student pack.

import type { FieldType, NoteTemplate, TemplateField, WorkspaceKind } from './template'

/** Required fields end their type with `*`; `=` gives the default. */
type FieldSpec = [key: string, label: string, type: `${FieldType}${'*' | ''}`, extra?: Partial<TemplateField>]

function pack(
  name: string, id: string, icon: string, description: string, specs: FieldSpec[],
  title: string, headings: (string | [heading: string, instruction: string])[], kinds: WorkspaceKind[],
): NoteTemplate {
  const fields = specs.map(([key, label, type, extra]): TemplateField => ({
    key, label, type: type.replace('*', '') as FieldType, required: type.endsWith('*'), ...extra,
  }))
  const lines = fields.filter((f) => f.type !== 'file' && f.type !== 'table').map((f) => `**${f.label}:** {{${f.key}}}`)
  // A table goes under the heading named after it.
  const under = (heading: string) => fields.find((f) => f.type === 'table' && f.label === heading)
  const sections = headings.map((h, i) => {
    if (Array.isArray(h)) return `## ${h[0]}\n\n<<ai: ${h[1]}>>\n`
    const table = under(h)
    if (table) return `## ${h}\n\n{{${table.key}}}\n`
    return `## ${h}\n${i === 0 ? '\n{{cursor}}' : ''}\n`
  })
  // The user writes above AI's sections, not inside one.
  if (Array.isArray(headings[0])) sections.unshift('{{cursor}}\n')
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
    [['experiment', 'Experiment', 'text*'], ['on', 'Date', 'date', today], ['partner', 'Partner', 'text'],
      ['results', 'Results', 'table', { columns: ['Measurement', 'Value', 'Unit', 'Notes'] }]],
    'Lab — {{experiment}}', ['Aim', 'Hypothesis', 'Method', 'Results', 'What went wrong', 'Conclusion'], ['course', 'research']),
  pack('Meeting', 'meeting', '🤝', 'Agenda, decisions and to-dos for a meeting.',
    [['topic', 'Topic', 'text*'], ['on', 'Date', 'date', today], ['people', 'People', 'text']],
    '{{topic}} — {{on}}', ['Agenda', 'Notes', 'Decisions', 'To do'], ['research']),
  pack('Draft', 'draft', '✍️', 'Take a piece of writing from idea to draft.',
    [['working_title', 'Working title', 'text*'], ['kind', 'Kind', 'choice', { options: ['Essay', 'Article', 'Story', 'Other'] }]],
    '{{working_title}}', ['Idea', 'Outline', 'Draft', 'To fix'], ['writing']),
  pack('Daily', 'daily', '📅', 'A note for today.', [],
    '{{date:YYYY-MM-DD}}', ['Today', 'Notes', 'Tomorrow'], ['personal']),
  pack('Weekly', 'weekly', '🗓️', 'Plan a week and look back on it.', [],
    'Week of {{date:YYYY-MM-DD}}', ['Plan', 'Notes', 'Done', 'Next week'], ['personal']),
  pack('Monthly', 'monthly', '📆', 'Goals for a month and how it went.', [],
    '{{date:MMMM YYYY}}', ['Goals', 'Notes', 'Looking back', 'Next month'], ['personal']),
  pack('Concept', 'concept', '💡', 'One idea explained: definition, intuition, example and pitfalls.', [['concept', 'Concept', 'text*']],
    '{{concept}}', [
      ['Definition', 'Define {{concept}} in two or three plain sentences.'],
      ['Intuition', 'Explain the idea behind {{concept}} with an everyday comparison.'],
      ['Example', 'Work through one short, concrete example of {{concept}}.'],
      ['Pitfalls', 'List two or three common mistakes about {{concept}}.'],
      ['Sources', 'List the sources you used, by title and site. If you used none, write: None yet.'],
    ], ['kb']),
]

/** Templates for this kind of workspace first; otherwise the given order. */
export function orderFor(templates: NoteTemplate[], kind: string | null | undefined): NoteTemplate[] {
  const fits = (t: NoteTemplate) => !!kind && !!t.workspaceKinds?.includes(kind as WorkspaceKind)
  return [...templates.filter(fits), ...templates.filter((t) => !fits(t))]
}
