// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import {
  Bot, GraduationCap, BookOpen, Search, FlaskConical, PenLine, ListChecks, Lightbulb, Globe, Brain, Library, Sparkles,
  type LucideIcon,
} from 'lucide-react'

const ICONS = { Bot, GraduationCap, BookOpen, Search, FlaskConical, PenLine, ListChecks, Lightbulb, Globe, Brain, Library, Sparkles }

export const AGENT_ICON_NAMES = Object.keys(ICONS) as (keyof typeof ICONS)[]

export const agentIcon = (name: string): LucideIcon => (ICONS as Record<string, LucideIcon>)[name] ?? Bot
