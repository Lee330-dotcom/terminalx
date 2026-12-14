// 全局悬停提示：把元素上的 title 属性换成应用内自绘的深色气泡。
// macOS 原生 title 气泡延迟长、部分场景不出现，统一走自绘渲染保证可见。

const TIP_DELAY_MS = 400
const GAP = 8

let installed = false
let tipEl: HTMLDivElement | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let active: HTMLElement | null = null

function ensureTipEl(): HTMLDivElement {
  if (tipEl?.isConnected) return tipEl
  const el = document.createElement('div')
  el.className = 'tx-hover-tip'
  el.setAttribute('role', 'tooltip')
  const s = el.style
  s.position = 'fixed'
  s.left = '0px'
  s.top = '0px'
  s.opacity = '0'
  s.maxWidth = '360px'
  s.padding = '5px 10px'
  s.borderRadius = '6px'
  s.background = 'rgba(20, 22, 26, 0.92)'
  s.color = '#fff'
  s.fontSize = '12px'
  s.lineHeight = '1.5'
  s.wordBreak = 'break-word'
  s.boxShadow = '0 4px 14px rgba(0, 0, 0, 0.28)'
  s.border = '1px solid rgba(255, 255, 255, 0.12)'
  s.pointerEvents = 'none'
  s.zIndex = '2147483000'
  s.transition = 'opacity 90ms ease'
  document.body.appendChild(el)
  tipEl = el
  return el
}

function hideTip(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  active = null
  if (tipEl) tipEl.style.opacity = '0'
}

function placeTip(target: HTMLElement, el: HTMLDivElement): void {
  const r = target.getBoundingClientRect()
  const tw = el.offsetWidth
  const th = el.offsetHeight
  let x = r.left + r.width / 2 - tw / 2
  x = Math.max(GAP, Math.min(x, window.innerWidth - tw - GAP))
  let y = r.bottom + GAP
  if (y + th > window.innerHeight - GAP) y = r.top - th - GAP
  el.style.left = `${Math.round(x)}px`
  el.style.top = `${Math.round(Math.max(GAP, y))}px`
  el.style.opacity = '1'
}

/** 读取 title 并转为 data-tip（同时移除 title，避免原生气泡叠加） */
function adoptTitle(target: HTMLElement): void {
  const attr = target.getAttribute('title')
  if (attr === null) return
  const text = attr.trim()
  target.dataset.tip = text
  target.removeAttribute('title')
  if (text && !target.hasAttribute('aria-label')) target.setAttribute('aria-label', text)
}

function schedule(target: HTMLElement): void {
  if (active === target) return
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  active = target
  if (tipEl) tipEl.style.opacity = '0'
  const text = (target.dataset.tip ?? '').trim()
  if (!text) return
  timer = setTimeout(() => {
    timer = null
    if (active !== target || !target.isConnected) return
    const el = ensureTipEl()
    el.textContent = text
    placeTip(target, el)
  }, TIP_DELAY_MS)
}

function onMouseOver(e: MouseEvent): void {
  if (!(e.target instanceof Element)) return
  const target = e.target.closest<HTMLElement>('[title], [data-tip]')
  if (!target) return
  adoptTitle(target)
  if (e.relatedTarget instanceof Node && target.contains(e.relatedTarget)) return
  schedule(target)
}

function onMouseOut(e: MouseEvent): void {
  const current = active
  if (!current) return
  if (e.relatedTarget instanceof Node && current.contains(e.relatedTarget)) return
  hideTip()
}

/** 全局安装一次；对运行期新增的 [title] 元素同样生效 */
export function installTitleTooltips(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('mouseover', onMouseOver, true)
  document.addEventListener('mouseout', onMouseOut, true)
  document.addEventListener('mousedown', hideTip, true)
  document.addEventListener('wheel', hideTip, { capture: true, passive: true })
  window.addEventListener('scroll', hideTip, true)
  window.addEventListener('resize', hideTip)
  window.addEventListener('blur', hideTip)
}
