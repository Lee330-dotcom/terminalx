// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyToClipboard } from '../clipboard'

const originalClipboard = navigator.clipboard
const originalExecCommand = document.execCommand

afterEach(() => {
  Object.defineProperty(navigator, 'clipboard', {
    value: originalClipboard,
    configurable: true,
    writable: true
  })
  document.execCommand = originalExecCommand
  vi.restoreAllMocks()
})

describe('copyToClipboard', () => {
  it('空文本不复制', async () => {
    const writeText = vi.fn()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true
    })
    expect(await copyToClipboard('')).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('剪贴板 API 可用时直接写入', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true
    })
    expect(await copyToClipboard('hello')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('hello')
  })

  it('剪贴板 API 失败时回退到 execCommand', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async () => {
          throw new Error('denied')
        })
      },
      configurable: true,
      writable: true
    })
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as unknown as typeof document.execCommand

    expect(await copyToClipboard('fallback')).toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('两种方式都失败时返回 false', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
      writable: true
    })
    document.execCommand = vi.fn(() => false) as unknown as typeof document.execCommand
    expect(await copyToClipboard('nope')).toBe(false)
  })

  it('没有剪贴板 API 时也能通过 execCommand 复制', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
      writable: true
    })
    const execCommand = vi.fn(() => true)
    document.execCommand = execCommand as unknown as typeof document.execCommand
    expect(await copyToClipboard('legacy')).toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })
})
