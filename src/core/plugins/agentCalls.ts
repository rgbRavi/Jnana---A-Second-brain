// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Which plugins have a function running for an agent right now. Its own module so the
// write APIs can ask without importing the tool registry.

const inFlight = new Map<string, number>()

const approving = new Map<string, number>()

function count(map: Map<string, number>, pluginId: string, by: 1 | -1): void {
  const n = (map.get(pluginId) ?? 0) + by
  if (n > 0) map.set(pluginId, n)
  else map.delete(pluginId)
}

export const countAgentCall = (pluginId: string, by: 1 | -1): void => count(inFlight, pluginId, by)
/** Approving is the user's own act, so its writes are allowed even while a run is in flight. */
export const countApproval = (pluginId: string, by: 1 | -1): void => count(approving, pluginId, by)

export const isInAgentCall = (pluginId: string): boolean => inFlight.has(pluginId) && !approving.has(pluginId)

/** Nothing a tool makes is live until approved: direct writes are refused while one runs. */
export function refuseWriteInAgentCall(pluginId: string): void {
  if (isInAgentCall(pluginId)) {
    throw new Error('Use run.emit while an agent is using your tool, so the user can review it first.')
  }
}
