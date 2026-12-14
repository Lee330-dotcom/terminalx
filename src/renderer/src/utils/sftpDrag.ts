/** 本地/远程窗格互相拖拽时的 MIME 与载荷结构，两端共用。 */
export const DRAG_MIME = 'application/x-terminalx-file'

export interface DragPayload {
  kind: 'local' | 'remote'
  path: string
  name: string
  isDirectory: boolean
}

export function setDragPayload(e: DragEvent, payload: DragPayload): void {
  e.dataTransfer?.setData(DRAG_MIME, JSON.stringify(payload))
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
}

export function isOurDrag(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes(DRAG_MIME)
}

export function readDragPayload(e: DragEvent): DragPayload | null {
  const raw = e.dataTransfer?.getData(DRAG_MIME)
  if (!raw) return null
  try {
    return JSON.parse(raw) as DragPayload
  } catch {
    return null
  }
}
