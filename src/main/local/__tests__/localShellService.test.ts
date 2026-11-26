import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { LocalPty, LocalPtySpawnOptions, LocalShellService } from '../localShellService'
import type { SessionEventSink } from '../../ssh/sessionManager'

interface StatusEvent {
  sessionId: string
  status: string
  errorMessage?: string
}

function createSink(): { sink: SessionEventSink; statuses: StatusEvent[]; data: string[] } {
  const statuses: StatusEvent[] = []
  const data: string[] = []
  const sink: SessionEventSink = {
    emitData: (_sessionId, bytes) => {
      data.push(Buffer.from(bytes).toString('utf8'))
    },
    emitStatus: (sessionId, status, errorMessage) => {
      statuses.push({ sessionId, status, errorMessage })
    }
  }
  return { sink, statuses, data }
}

/** 假 PTY：记录调用并允许测试手动触发数据与退出 */
class FakePty implements LocalPty {
  readonly pid = 4242
  written: string[] = []
  resized: { cols: number; rows: number }[] = []
  killed = false
  private dataCb?: (data: string) => void
  private exitCb?: (event: { exitCode: number; signal?: number }) => void

  write(data: string): void {
    this.written.push(data)
  }
  resize(cols: number, rows: number): void {
    this.resized.push({ cols, rows })
  }
  kill(): void {
    this.killed = true
  }
  onData(cb: (data: string) => void): void {
    this.dataCb = cb
  }
  onExit(cb: (event: { exitCode: number; signal?: number }) => void): void {
    this.exitCb = cb
  }
  emitData(data: string): void {
    this.dataCb?.(data)
  }
  emitExit(exitCode = 0): void {
    this.exitCb?.({ exitCode })
  }
}

describe('LocalShellService', () => {
  let created: FakePty
  let spawnOptions: LocalPtySpawnOptions[]

  beforeEach(() => {
    created = new FakePty()
    spawnOptions = []
    vi.spyOn(process, 'kill').mockImplementation(() => true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function createService(overrides: { factoryThrows?: Error } = {}): {
    service: LocalShellService
    sink: ReturnType<typeof createSink>
  } {
    const { sink, statuses, data } = createSink()
    const service = new LocalShellService(sink, {
      platform: 'darwin',
      factory: (opts) => {
        spawnOptions.push(opts)
        if (overrides.factoryThrows) throw overrides.factoryThrows
        return created
      }
    })
    return { service, sink: { sink, statuses, data } }
  }

  it('打开会话后状态依次为 connecting、connected', async () => {
    const { service, sink } = createService()
    const { sessionId } = await service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })

    expect(sessionId).toBeTruthy()
    expect(sink.statuses.map((s) => s.status)).toEqual(['connecting', 'connected'])
    expect(service.has(sessionId)).toBe(true)
  })

  it('按配置的 shell、参数、目录与环境启动', async () => {
    const { service } = createService()
    await service.open({
      shell: '/bin/zsh',
      args: ['-l'],
      cwd: '/tmp',
      env: { FOO: 'bar' }
    })

    expect(spawnOptions[0].file).toBe('/bin/zsh')
    expect(spawnOptions[0].args).toEqual(['-l'])
    expect(spawnOptions[0].cwd).toBe('/tmp')
    expect(spawnOptions[0].env.FOO).toBe('bar')
    // 系统环境变量必须保留
    expect(spawnOptions[0].env.PATH).toBe(process.env.PATH)
  })

  it('未配置目录时回落到用户主目录', async () => {
    const { service } = createService()
    await service.open({ shell: '/bin/zsh', args: [], cwd: '  ', env: {} })
    expect(spawnOptions[0].cwd).not.toBe('')
  })

  it('输入被写入 PTY', async () => {
    const { service } = createService()
    const { sessionId } = await service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })
    service.input(sessionId, new TextEncoder().encode('ls\r'))
    expect(created.written).toEqual(['ls\r'])
  })

  it('尺寸变化同步给 PTY', async () => {
    const { service } = createService()
    const { sessionId } = await service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })
    service.resize(sessionId, 120, 40)
    expect(created.resized).toEqual([{ cols: 120, rows: 40 }])
  })

  it('PTY 输出按会话推送数据', async () => {
    const { service, sink } = createService()
    await service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })
    created.emitData('hello')
    expect(sink.data).toEqual(['hello'])
  })

  it('shell 退出后状态变为 disconnected 且会话被回收', async () => {
    const { service, sink } = createService()
    const { sessionId } = await service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })
    created.emitExit(0)

    const last = sink.statuses[sink.statuses.length - 1]
    expect(last.status).toBe('disconnected')
    expect(service.has(sessionId)).toBe(false)
  })

  it('关闭会话会按进程组回收 PTY', async () => {
    const { service } = createService()
    const { sessionId } = await service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })
    await service.close(sessionId)

    expect(created.killed).toBe(true)
    expect(process.kill).toHaveBeenCalledWith(-4242, 'SIGHUP')
    expect(service.has(sessionId)).toBe(false)
  })

  it('disposeAll 回收全部本地 shell', async () => {
    const { service } = createService()
    await service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })
    service.disposeAll()
    expect(created.killed).toBe(true)
    expect(service.has('any')).toBe(false)
  })

  it('启动失败时给出可读错误并推 error 状态', async () => {
    const { service, sink } = createService({ factoryThrows: new Error('spawn failed') })
    await expect(service.open({ shell: '/bin/zsh', args: [], cwd: '', env: {} })).rejects.toThrow(
      'spawn failed'
    )

    const last = sink.statuses[sink.statuses.length - 1]
    expect(last.status).toBe('error')
    expect(last.errorMessage).toBe('spawn failed')
  })

  it('没有可用 shell 时直接报错且不创建会话', async () => {
    const { service, sink } = createService()
    await expect(service.open({ shell: '', args: [], cwd: '', env: {} })).rejects.toThrow(/shell/i)
    expect(spawnOptions).toHaveLength(0)
    expect(sink.statuses).toHaveLength(0)
  })
})
