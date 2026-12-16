/**
 * 堡垒机网页自动化用的自包含 DOM 助手。
 *
 * 约束：每个导出函数内部不得引用模块作用域变量——主进程通过 `fn.toString()`
 * 注入 `webContents.executeJavaScript`，单测则在 jsdom 中直接调用同一份代码。
 */

export interface PageClickOptions {
  /** 默认 true：规范化后的整段文本严格相等；false 时允许包含 */
  exact?: boolean
  /** 候选选择器覆盖，默认覆盖常见可点击节点 */
  selector?: string
}

export function pageClickByText(text: string | string[], options: PageClickOptions = {}): boolean {
  const targets = (Array.isArray(text) ? text : [text]).map((t) =>
    String(t).replace(/\s+/g, ' ').trim().toLowerCase()
  )
  if (targets.length === 0) return false
  const exact = options.exact !== false
  const selector =
    options.selector ||
    'a,button,[role="button"],[role="menuitem"],[role="tab"],[role="option"],li,span,div,label,p,input[type="button"],input[type="submit"]'

  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.opacity === '0'
      ) {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }

  const isDisabled = (el: Element): boolean => {
    if ((el as HTMLButtonElement).disabled === true) return true
    if (el.getAttribute('aria-disabled') === 'true') return true
    const cls = typeof el.className === 'string' ? el.className : ''
    return /\b(disabled|is-disabled)\b/i.test(cls)
  }

  const depthOf = (el: Element): number => {
    let d = 0
    let node: Element | null = el
    while (node) {
      d++
      node = node.parentElement
    }
    return d
  }

  const click = (el: Element): void => {
    try {
      ;(el as HTMLElement).scrollIntoView({ block: 'center' })
    } catch {
      // jsdom 或不可滚动容器：忽略
    }
    const fire = (type: string): void => {
      const init: MouseEventInit = { bubbles: true, cancelable: true, button: 0 }
      let ev: Event
      if (type.startsWith('pointer') && typeof window.PointerEvent === 'function') {
        ev = new window.PointerEvent(type, init)
      } else {
        ev = new window.MouseEvent(type, init)
      }
      el.dispatchEvent(ev)
    }
    fire('pointerover')
    fire('mouseover')
    fire('pointerdown')
    fire('mousedown')
    fire('pointerup')
    fire('mouseup')
    fire('click')
  }

  interface Candidate {
    el: Element
    rank: number
    match: number
    textLen: number
    clickable: number
    depth: number
    order: number
  }
  const candidates: Candidate[] = []
  const elements = Array.from(document.querySelectorAll(selector))
  elements.forEach((el, order) => {
    if (el.closest('#terminalx-bastion-hint')) return
    if (!isVisible(el) || isDisabled(el)) return
    let raw = ''
    if (el.tagName === 'INPUT') {
      raw = String((el as HTMLInputElement).value || '')
    }
    if (!raw) {
      const inner = (el as HTMLElement).innerText
      raw = typeof inner === 'string' ? inner : (el.textContent ?? '')
    }
    const normalized = raw.replace(/\s+/g, ' ').trim().toLowerCase()
    if (!normalized) return
    const label = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    let match = -1
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i]
      if (exact) {
        if (normalized === target || (label && label === target)) {
          match = i
          break
        }
      } else if (normalized.includes(target) || (label && label.includes(target))) {
        match = i
        break
      }
    }
    if (match < 0) return
    const tag = el.tagName
    const role = el.getAttribute('role') || ''
    const clickable =
      tag === 'A' ||
      tag === 'BUTTON' ||
      tag === 'INPUT' ||
      role === 'button' ||
      role === 'menuitem' ||
      role === 'tab' ||
      el.hasAttribute('onclick') ||
      window.getComputedStyle(el).cursor === 'pointer'
        ? 0
        : 1
    candidates.push({
      el,
      rank: exact ? 0 : 1,
      match,
      textLen: normalized.length,
      clickable,
      depth: depthOf(el),
      order
    })
  })
  if (candidates.length === 0) return false
  candidates.sort(
    (a, b) =>
      a.match - b.match ||
      a.clickable - b.clickable ||
      a.textLen - b.textLen ||
      b.depth - a.depth ||
      a.order - b.order
  )
  click(candidates[0].el)
  return true
}

export function pageHasText(text: string | string[], exact = false): boolean {
  const targets = (Array.isArray(text) ? text : [text]).map((t) =>
    String(t).replace(/\s+/g, ' ').trim().toLowerCase()
  )
  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const nodes = Array.from(document.querySelectorAll('body *:not(script):not(style):not(noscript)'))
  for (const el of nodes) {
    if (el.closest('#terminalx-bastion-hint')) continue
    if (!isVisible(el)) continue
    const inner = (el as HTMLElement).innerText
    const raw = typeof inner === 'string' ? inner : (el.textContent ?? '')
    const normalized = raw.replace(/\s+/g, ' ').trim().toLowerCase()
    if (!normalized) continue
    for (const target of targets) {
      if (exact ? normalized === target : normalized.includes(target)) return true
    }
  }
  return false
}

export function pageLoginState(): 'login' | 'logged-in' | 'loading' | 'unknown' {
  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const anyVisible = (selector: string): boolean =>
    Array.from(document.querySelectorAll(selector)).some((el) => isVisible(el))
  if (
    anyVisible('#loginForm') ||
    anyVisible('#loginBtn') ||
    anyVisible('#inputPassword') ||
    anyVisible('input[type="password"]')
  ) {
    return 'login'
  }
  const body = document.body
  const inner = body ? (body as HTMLElement).innerText : ''
  const text = (typeof inner === 'string' ? inner : (body?.textContent ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return document.readyState === 'complete' ? 'unknown' : 'loading'
  const host = String(location.hostname || '').toLowerCase()
  const isBastionHost = host === 'pum.haier.net' || host === '10.132.0.70'
  if (!isBastionHost) return 'login'
  const markers = ['账号设置', '退出', '工作台', '个人账号', '运维审计', '访问记录', '常用服务']
  if (markers.some((m) => text.includes(m))) return 'logged-in'
  const authMarkers = [
    '统一身份认证',
    '为了您的账号安全',
    '验证您的身份',
    '身份验证',
    '二次验证',
    '双因子',
    '动态口令',
    '短信验证码',
    '人脸验证',
    '人脸识别',
    '扫码登录',
    '验证码登录'
  ]
  if (authMarkers.some((m) => text.includes(m))) return 'login'
  const path = String(location.pathname || '')
  if (/\/login(\/|$)/.test(path) || path.includes('/shterm/login')) return 'loading'
  if (text.length > 50 && document.querySelectorAll('a,button,li').length > 3) return 'logged-in'
  return 'unknown'
}

export function pageShowHint(text: string): void {
  let el = document.getElementById('terminalx-bastion-hint')
  if (!el) {
    el = document.createElement('div')
    el.id = 'terminalx-bastion-hint'
    el.style.position = 'fixed'
    el.style.top = '12px'
    el.style.left = '50%'
    el.style.transform = 'translateX(-50%)'
    el.style.zIndex = '2147483647'
    el.style.background = '#1f2937'
    el.style.color = '#ffffff'
    el.style.padding = '10px 18px'
    el.style.borderRadius = '6px'
    el.style.fontSize = '14px'
    el.style.lineHeight = '1.5'
    el.style.fontFamily = 'system-ui, -apple-system, sans-serif'
    el.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.25)'
    el.style.pointerEvents = 'none'
    el.style.maxWidth = '80vw'
    el.style.textAlign = 'center'
    document.body.appendChild(el)
  }
  el.textContent = text
}

export function pageHideHint(): void {
  const el = document.getElementById('terminalx-bastion-hint')
  if (el && el.parentNode) el.parentNode.removeChild(el)
}

export function pageClickTopRightButton(indexFromRight = 2): boolean {
  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const headerHeight = Math.min(130, Math.max(80, window.innerHeight * 0.12))
  const selector =
    'a,button,[role="button"],[role="menuitem"],[onclick],[class*="btn"],[class*="icon"],[class*="menu"],[class*="user"]'
  const seen = new Set<Element>()
  interface Item {
    el: Element
    right: number
  }
  const clusters: Item[] = []
  for (const raw of Array.from(document.querySelectorAll(selector))) {
    if (raw.closest('#terminalx-bastion-hint')) continue
    if (!isVisible(raw)) continue
    const rect = raw.getBoundingClientRect()
    if (rect.top > headerHeight || rect.bottom <= 0) continue
    if (rect.left < window.innerWidth / 2) continue
    const container = raw.closest('a,button,[role="button"],li') || raw
    if (seen.has(container)) continue
    seen.add(container)
    const cr = container.getBoundingClientRect()
    if (cr.width === 0 && cr.height === 0) continue
    // 嵌套在同一按钮里的文字节点不重复计数
    if (
      clusters.some(
        (c) =>
          Math.abs(c.right - cr.right) < 4 &&
          Math.abs(c.el.getBoundingClientRect().top - cr.top) < 4
      )
    ) {
      continue
    }
    clusters.push({ el: container, right: cr.right })
  }
  if (clusters.length === 0) return false
  clusters.sort((a, b) => b.right - a.right)
  const picked = clusters[Math.min(Math.max(indexFromRight - 1, 0), clusters.length - 1)]
  const el = picked.el
  try {
    ;(el as HTMLElement).scrollIntoView({ block: 'center' })
  } catch {
    // ignore
  }
  const fire = (type: string): void => {
    const init: MouseEventInit = { bubbles: true, cancelable: true, button: 0 }
    const ev =
      type.startsWith('pointer') && typeof window.PointerEvent === 'function'
        ? new window.PointerEvent(type, init)
        : new window.MouseEvent(type, init)
    el.dispatchEvent(ev)
  }
  fire('mouseover')
  fire('mousedown')
  fire('mouseup')
  fire('click')
  return true
}

export interface PageKeyPageState {
  onPage: boolean
  hasKeys: boolean
  empty: boolean
  hasAddButton: boolean
}

export function pageKeyPageState(): PageKeyPageState {
  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const body = document.body
  const inner = body ? (body as HTMLElement).innerText : ''
  const rawText = typeof inner === 'string' ? inner : (body?.textContent ?? '')
  let controlText = ''
  for (const control of Array.from(document.querySelectorAll('textarea,input'))) {
    if (!isVisible(control)) continue
    const value = (control as HTMLInputElement | HTMLTextAreaElement).value
    if (value) controlText += ` ${value}`
  }
  const text = `${rawText} ${controlText}`.replace(/\s+/g, ' ').trim()
  const url = String(location.href || '')
  const onPage =
    /密钥管理/.test(text) ||
    /密钥串/.test(text) ||
    /新增密钥|新建密钥/.test(text) ||
    /sshkey/i.test(url)
  const keyMaterial =
    /ssh-(?:rsa|ed25519|ecdsa)/.test(text) || /SHA256:[A-Za-z0-9+/]{20,}/.test(text)
  const seenRows = new Set<Element>()
  let rows = 0
  const rowSelectors = ['table tbody tr', '.el-table__row', '.ant-table-row']
  for (const selector of rowSelectors) {
    for (const tr of Array.from(document.querySelectorAll(selector))) {
      if (seenRows.has(tr) || !isVisible(tr)) continue
      seenRows.add(tr)
      const innerRow = (tr as HTMLElement).innerText
      const t = (typeof innerRow === 'string' ? innerRow : (tr.textContent ?? ''))
        .replace(/\s+/g, ' ')
        .trim()
      if (!t || /暂无数据|暂无密钥|没有数据|无数据/.test(t)) continue
      rows++
    }
  }
  const actionLabels = [
    '删除密钥串',
    '删除密钥',
    '禁用密钥串',
    '禁用密钥',
    '启用密钥串',
    '编辑密钥',
    '修改密钥'
  ]
  let actions = 0
  for (const el of Array.from(document.querySelectorAll('a,button,[role="button"],span,div'))) {
    if (!isVisible(el)) continue
    const innerEl = (el as HTMLElement).innerText
    const raw = (typeof innerEl === 'string' ? innerEl : (el.textContent ?? ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (raw && raw.length <= 12 && actionLabels.includes(raw)) actions++
  }
  const empty = /暂无数据|暂无密钥|没有数据|无数据/.test(text)
  const addLabels = ['新建', '新增密钥', '新建密钥', '新增', '增加密钥串']
  let hasAddButton = false
  for (const el of Array.from(document.querySelectorAll('a,button,[role="button"],span,div'))) {
    if (!isVisible(el)) continue
    const innerEl = (el as HTMLElement).innerText
    const raw = (typeof innerEl === 'string' ? innerEl : (el.textContent ?? ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (addLabels.includes(raw)) {
      hasAddButton = true
      break
    }
  }
  return {
    onPage,
    hasKeys: keyMaterial || rows > 0 || actions > 0,
    empty,
    hasAddButton
  }
}

export function pageFillKeyForm(
  publicKey: string,
  title: string
): { title: boolean; key: boolean } {
  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const setValue = (el: Element, value: string): void => {
    const proto =
      el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const desc = Object.getOwnPropertyDescriptor(proto, 'value')
    if (desc && typeof desc.set === 'function') {
      desc.set.call(el, value)
    } else {
      ;(el as HTMLInputElement | HTMLTextAreaElement).value = value
    }
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.dispatchEvent(new Event('blur', { bubbles: true }))
  }
  const hintOf = (el: Element): string => {
    const parts: string[] = []
    for (const attr of ['placeholder', 'name', 'id', 'aria-label', 'ng-model', 'formcontrolname']) {
      const v = el.getAttribute(attr)
      if (v) parts.push(v)
    }
    const label = el.getAttribute('aria-label') || el.getAttribute('title')
    if (label) parts.push(label)
    const labels = (el as HTMLInputElement).labels
    if (labels) {
      for (const l of Array.from(labels)) parts.push(l.textContent || '')
    }
    const group = el.closest(
      '.form-group,.form-item,.control-group,.el-form-item,.ant-form-item,.layui-form-item,.modal-body,.dialog-content'
    )
    if (group) {
      const innerGroup = (group as HTMLElement).innerText
      const text = typeof innerGroup === 'string' ? innerGroup : (group.textContent ?? '')
      parts.push(text.slice(0, 200))
    }
    return parts.join(' ').toLowerCase()
  }
  const findDialog = (): Element | null => {
    const selectors = [
      '.modal-dialog',
      '.modal',
      '.el-dialog',
      '.layui-layer',
      '.ant-modal',
      '[role="dialog"]',
      '.dialog',
      '.popup'
    ]
    for (const sel of selectors) {
      const el = Array.from(document.querySelectorAll(sel)).find((node) => isVisible(node))
      if (el) return el
    }
    return null
  }
  const scope: ParentNode = findDialog() || document
  const textareas = Array.from(scope.querySelectorAll('textarea')).filter((el) => isVisible(el))
  let keyEl: Element | null = null
  for (const ta of textareas) {
    const hint = hintOf(ta)
    if (/密钥串|ssh-rsa|公钥|key/.test(hint)) {
      keyEl = ta
      break
    }
  }
  if (!keyEl && textareas.length > 0) keyEl = textareas[textareas.length - 1]
  // 部分版本用单行输入承载密钥串
  if (!keyEl) {
    const inputsForKeys = Array.from(scope.querySelectorAll('input')).filter((el) => {
      if (!isVisible(el)) return false
      const type = (el.getAttribute('type') || 'text').toLowerCase()
      if (!['text', 'search', 'url'].includes(type)) return false
      return /密钥串|ssh-rsa|公钥/.test(hintOf(el))
    })
    if (inputsForKeys.length > 0) keyEl = inputsForKeys[0]
  }
  const titleInputs = Array.from(scope.querySelectorAll('input')).filter((el) => {
    if (!isVisible(el)) return false
    const type = (el.getAttribute('type') || 'text').toLowerCase()
    if (!['text', 'search', ''].includes(type)) return false
    if (el === keyEl) return false
    // 关闭对话框的隐藏 input / 复选框等排除
    if (type === 'hidden') return false
    return true
  })
  let titleEl: Element | null = null
  for (const input of titleInputs) {
    if (/标题|title|名称|标识|name/.test(hintOf(input))) {
      titleEl = input
      break
    }
  }
  if (!titleEl && titleInputs.length > 0) titleEl = titleInputs[0]
  let keyFilled = false
  if (keyEl) {
    setValue(keyEl, publicKey)
    keyFilled = true
  }
  let titleFilled = false
  if (titleEl) {
    const current = String((titleEl as HTMLInputElement).value || '')
    if (!current.trim()) setValue(titleEl, title)
    titleFilled = true
  }
  return { title: titleFilled, key: keyFilled }
}

export function pageKeyFormState(): { open: boolean } {
  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const hintOf = (el: Element): string => {
    const parts: string[] = []
    for (const attr of ['placeholder', 'name', 'id', 'aria-label', 'ng-model', 'formcontrolname']) {
      const v = el.getAttribute(attr)
      if (v) parts.push(v)
    }
    const labels = (el as HTMLInputElement).labels
    if (labels) {
      for (const l of Array.from(labels)) parts.push(l.textContent || '')
    }
    const group = el.closest(
      '.form-group,.form-item,.control-group,.el-form-item,.ant-form-item,.layui-form-item,.modal-body,.dialog-content'
    )
    if (group)
      parts.push(((group as HTMLElement).innerText || group.textContent || '').slice(0, 200))
    return parts.join(' ').toLowerCase()
  }
  const textareas = Array.from(document.querySelectorAll('textarea')).filter((el) => isVisible(el))
  if (
    textareas.some((ta) => {
      const hint = hintOf(ta)
      return /密钥串|ssh-rsa|公钥|key/.test(hint)
    })
  ) {
    return { open: true }
  }
  const inputs = Array.from(document.querySelectorAll('input')).filter((el) => {
    if (!isVisible(el)) return false
    const type = (el.getAttribute('type') || 'text').toLowerCase()
    if (!['text', 'search', 'url'].includes(type)) return false
    return /密钥串|ssh-rsa|公钥/.test(hintOf(el))
  })
  return { open: inputs.length > 0 }
}

export function pageClickDialogButton(labels: string[]): boolean {
  const normalizedLabels = labels.map((l) => String(l).replace(/\s+/g, ' ').trim().toLowerCase())
  const isVisible = (el: Element): boolean => {
    if (!el.isConnected) return false
    let node: Element | null = el
    while (node) {
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false
      }
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false
      node = node.parentElement
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  const isDisabled = (el: Element): boolean => {
    if ((el as HTMLButtonElement).disabled === true) return true
    if (el.getAttribute('aria-disabled') === 'true') return true
    const cls = typeof el.className === 'string' ? el.className : ''
    return /\b(disabled|is-disabled)\b/i.test(cls)
  }
  const click = (el: Element): void => {
    const fire = (type: string): void => {
      const init: MouseEventInit = { bubbles: true, cancelable: true, button: 0 }
      const ev =
        type.startsWith('pointer') && typeof window.PointerEvent === 'function'
          ? new window.PointerEvent(type, init)
          : new window.MouseEvent(type, init)
      el.dispatchEvent(ev)
    }
    fire('mouseover')
    fire('mousedown')
    fire('mouseup')
    fire('click')
  }
  const tryScope = (scope: ParentNode): boolean => {
    const els = Array.from(
      scope.querySelectorAll(
        'a,button,[role="button"],input[type="button"],input[type="submit"],span,div'
      )
    )
    const matched: { el: Element; order: number }[] = []
    els.forEach((el, order) => {
      if (!isVisible(el) || isDisabled(el)) return
      let raw = ''
      if (el.tagName === 'INPUT') raw = String((el as HTMLInputElement).value || '')
      if (!raw) {
        const inner = (el as HTMLElement).innerText
        raw = typeof inner === 'string' ? inner : (el.textContent ?? '')
      }
      const text = raw.replace(/\s+/g, ' ').trim().toLowerCase()
      if (!text) return
      if (normalizedLabels.includes(text)) matched.push({ el, order })
    })
    if (matched.length === 0) return false
    // 文本最短且最深的通常是按钮本身
    matched.sort((a, b) => {
      const depthOf = (el: Element): number => {
        let d = 0
        let n: Element | null = el
        while (n) {
          d++
          n = n.parentElement
        }
        return d
      }
      return depthOf(b.el) - depthOf(a.el) || a.order - b.order
    })
    click(matched[0].el)
    return true
  }
  const dialogSelectors = [
    '.modal-dialog',
    '.modal',
    '.el-dialog',
    '.layui-layer',
    '.ant-modal',
    '[role="dialog"]',
    '.dialog',
    '.popup'
  ]
  for (const sel of dialogSelectors) {
    const dialogs = Array.from(document.querySelectorAll(sel)).filter((el) => isVisible(el))
    for (const dialog of dialogs) {
      if (tryScope(dialog)) return true
    }
  }
  return false
}
