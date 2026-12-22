// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Which plugins have a function running for an agent right now. Its own module so the
// write APIs can ask without importing the tool registry.

const inFlight = new Map<string, number>()

export function countAgentCall(pluginId: string, by: 1 | -1): void {
  const n = (inFlight.get(pluginId) ?? 0) + by
  if (n > 0) inFlight.set(pluginId, n)
  else inFlight.delete(pluginId)
}

export const isInAgentCall = (pluginId: string): boolean => inFlight.has(pluginId)

/** Nothing a tool makes is live until approved: direct writes are refused while one runs. */
export function refuseWriteInAgentCall(pluginId: string): void {
  if (isInAgentCall(pluginId)) {
    throw new Error('Use run.emit while an agent is using your tool, so the user can review it first.')
  }
}
