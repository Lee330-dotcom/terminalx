export interface BroadcastState {
  active: boolean
  paneIds: string[]
  tabId: string | null
}

export function emptyBroadcastState(): BroadcastState {
  return { active: false, paneIds: [], tabId: null }
}

export type SessionInputSender = (sessionId: string, data: Uint8Array) => void

/** 广播中的窗格把键入内容同时发往所有选中会话；非广播窗格只发自己 */
export function dispatchSessionInput(
  send: SessionInputSender,
  sessionId: string,
  data: Uint8Array,
  broadcastTargets?: readonly string[]
): void {
  const targets = broadcastTargets && broadcastTargets.length > 0 ? broadcastTargets : [sessionId]
  const seen = new Set<string>()
  for (const target of targets) {
    if (seen.has(target)) continue
    seen.add(target)
    send(target, data)
  }
}
