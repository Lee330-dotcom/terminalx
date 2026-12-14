// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installTitleTooltips } from '../tooltip'

function hover(el: Element): void {
  el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
}
function leave(el: Element): void {
  el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
}

function makeButton(title?: string): HTMLButtonElement {
  const btn = document.createElement('button')
  if (title !== undefined) btn.title = title
  document.body.appendChild(btn)
  return btn
}

beforeAll(() => installTitleTooltips())

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = ''
})

afterEach(() => {
  vi.useRealTimers()
})

describe('全局悬停提示', () => {
  it('悬停后延迟显示 title 内容，并移除原生 title', () => {
    const btn = makeButton('关闭')
    hover(btn)
    expect(document.querySelector('.tx-hover-tip')).toBeNull()
    vi.advanceTimersByTime(400)
    const tip = document.querySelector('.tx-hover-tip') as HTMLElement
    expect(tip).not.toBeNull()
    expect(tip.textContent).toBe('关闭')
    expect(tip.style.opacity).toBe('1')
    expect(btn.getAttribute('title')).toBeNull()
    expect(btn.dataset.tip).toBe('关闭')
    expect(btn.getAttribute('aria-label')).toBe('关闭')
  })

  it('未到延迟就移出则不再显示', () => {
    const btn = makeButton('上传')
    hover(btn)
    vi.advanceTimersByTime(200)
    leave(btn)
    vi.advanceTimersByTime(400)
    const tip = document.querySelector<HTMLElement>('.tx-hover-tip')
    expect(tip?.style.opacity ?? '0').toBe('0')
  })

  it('显示后移出立即隐藏', () => {
    const btn = makeButton('刷新')
    hover(btn)
    vi.advanceTimersByTime(400)
    const tip = document.querySelector('.tx-hover-tip') as HTMLElement
    expect(tip.style.opacity).toBe('1')
    leave(btn)
    expect(tip.style.opacity).toBe('0')
  })

  it('无 title 的按钮不显示提示', () => {
    const btn = makeButton()
    hover(btn)
    vi.advanceTimersByTime(400)
    expect(document.querySelector('.tx-hover-tip')).toBeNull()
  })
})
