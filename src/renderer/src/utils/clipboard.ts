/**
 * 剪贴板写入。
 *
 * 优先用 Clipboard API；部分环境（非安全上下文、权限受限）会失败，
 * 回退到隐藏 textarea + execCommand，两者都失败返回 false 由调用方提示。
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 继续走兜底方案
  }

  try {
    if (typeof document === 'undefined' || !document.body) return false
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.left = '-9999px'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}
