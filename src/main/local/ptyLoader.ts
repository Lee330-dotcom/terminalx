import type { LocalPty, LocalPtyFactory, LocalPtySpawnOptions } from './localShellService'

/**
 * 懒加载 node-pty。
 *
 * 单独抽出来的原因：node-pty 是原生模块，加载失败（ABI 不匹配、asar 未解包、
 * 平台没有预编译二进制）不能让整个应用起不来——SSH 主链路必须照常可用。
 * 因此这里把底层异常翻译成用户能看懂的一句话。
 */
export async function loadNodePtyFactory(): Promise<LocalPtyFactory> {
  let mod: { spawn?: (...args: unknown[]) => unknown }
  try {
    mod = (await import('node-pty')) as unknown as { spawn?: (...args: unknown[]) => unknown }
  } catch (err) {
    throw new Error(
      `本地终端组件加载失败：${err instanceof Error ? err.message : String(err)}。请重新安装应用后再试`
    )
  }
  const spawn = mod.spawn
  if (typeof spawn !== 'function') {
    throw new Error('本地终端组件加载失败：node-pty 不可用，请重新安装应用后再试')
  }
  return (opts: LocalPtySpawnOptions): LocalPty => {
    const pty = spawn(opts.file, opts.args, {
      name: opts.name,
      cols: opts.cols,
      rows: opts.rows,
      cwd: opts.cwd,
      env: opts.env
    }) as {
      pid: number
      write(data: string): void
      resize(cols: number, rows: number): void
      kill(signal?: string): void
      onData(cb: (data: string) => void): void
      onExit(cb: (event: { exitCode: number; signal?: number }) => void): void
    }
    return pty
  }
}
