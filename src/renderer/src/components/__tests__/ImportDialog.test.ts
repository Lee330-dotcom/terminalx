// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount, VueWrapper } from '@vue/test-utils'
import ElementPlus, { ElMessage } from 'element-plus'
import ImportDialog from '../ImportDialog.vue'
import { t } from '../../i18n'
import type { BastionImportResult, ImportPreview } from '@shared/types'

const PREVIEW: ImportPreview = {
  ok: true,
  kind: 'bastion',
  rows: [
    {
      name: 'haieradmin@10.250.4.52',
      host: '10.132.0.70',
      port: 22,
      username: '25029018/10.250.4.52/haieradmin',
      remark: '透传目标 10.250.4.52'
    }
  ],
  total: 1,
  duplicates: 0,
  invalid: 0,
  samples: ['haieradmin@10.250.4.52']
}

type ProgressCb = (ev: { stage: string }) => void

interface ApiMock {
  openFileDialog: ReturnType<typeof vi.fn>
  importPreview: ReturnType<typeof vi.fn>
  importApply: ReturnType<typeof vi.fn>
  downloadImportTemplate: ReturnType<typeof vi.fn>
  startBastionImport: ReturnType<typeof vi.fn>
  onBastionImportProgress: ReturnType<typeof vi.fn>
}

let progressCb: ProgressCb | null = null

function makeApi(): ApiMock {
  return {
    openFileDialog: vi.fn(async () => null),
    importPreview: vi.fn(async () => PREVIEW),
    importApply: vi.fn(async () => ({ created: 1, skippedDuplicates: 0, skippedErrors: 0 })),
    downloadImportTemplate: vi.fn(async () => '/tmp/terminalx-import-template.csv'),
    startBastionImport: vi.fn(async (): Promise<BastionImportResult> => ({
      ok: true,
      filePath: '/tmp/bastion-1/Xshell.csv',
      privateKeyPath: '/Users/me/.ssh/id_rsa_pum_bastion_1',
      keyMode: 'existing'
    })),
    onBastionImportProgress: vi.fn((cb: ProgressCb) => {
      progressCb = cb
      return () => {
        progressCb = null
      }
    })
  }
}

function api(): ApiMock {
  return (window as unknown as { api: ApiMock }).api
}

class ResizeObserverStub {
  observe(): void {
    /* jsdom stub */
  }
  unobserve(): void {
    /* jsdom stub */
  }
  disconnect(): void {
    /* jsdom stub */
  }
}

async function mountDialog(): Promise<VueWrapper> {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
  }
  const wrapper = mount(ImportDialog, {
    props: { visible: true },
    global: { plugins: [ElementPlus] },
    attachTo: document.body
  })
  await flushPromises()
  return wrapper
}

function findButton(wrapper: VueWrapper, text: string): DOMWrapper<Element> | undefined {
  return wrapper.findAll('button').find((b) => b.text().includes(text))
}

beforeEach(() => {
  vi.restoreAllMocks()
  progressCb = null
  ;(window as unknown as { api: ApiMock }).api = makeApi()
  vi.spyOn(ElMessage, 'success').mockImplementation(
    () => ({ close: () => undefined }) as ReturnType<typeof ElMessage.success>
  )
  vi.spyOn(ElMessage, 'error').mockImplementation(
    () => ({ close: () => undefined }) as ReturnType<typeof ElMessage.error>
  )
  vi.spyOn(ElMessage, 'info').mockImplementation(
    () => ({ close: () => undefined }) as ReturnType<typeof ElMessage.info>
  )
  document.body.innerHTML = ''
})

describe('ImportDialog 堡垒机一键导入', () => {
  it('点击一键导入展示进度，完成后回填 CSV 与已有私钥并隐藏密码输入', async () => {
    let resolveStart!: (result: BastionImportResult) => void
    api().startBastionImport = vi.fn(
      () =>
        new Promise<BastionImportResult>((resolve) => {
          resolveStart = resolve
        })
    )
    const wrapper = await mountDialog()
    const oneClick = wrapper.find('.import-oneclick button')
    expect(oneClick.exists()).toBe(true)
    expect(oneClick.text()).toContain(t('import.oneClickBtn'))

    await oneClick.trigger('click')
    await flushPromises()
    expect(api().startBastionImport).toHaveBeenCalledTimes(1)
    expect(progressCb).toBeTruthy()

    progressCb?.({ stage: 'login-required' })
    await flushPromises()
    expect(wrapper.find('.import-oneclick-hint').text()).toContain(
      t('import.oneClickStage.login-required')
    )

    resolveStart({
      ok: true,
      filePath: '/tmp/bastion-1/Xshell.csv',
      privateKeyPath: '/Users/me/.ssh/id_rsa_pum_bastion_1',
      keyMode: 'existing'
    })
    await flushPromises()

    expect(api().importPreview).toHaveBeenCalledWith({
      kind: 'bastion',
      filePath: '/tmp/bastion-1/Xshell.csv'
    })
    expect(wrapper.find('.import-key-info').exists()).toBe(true)
    expect((wrapper.find('.import-key-info input').element as HTMLInputElement).value).toBe(
      '/Users/me/.ssh/id_rsa_pum_bastion_1'
    )
    expect(wrapper.find('.import-key-note').text()).toContain(t('import.privateKeyExisting'))
    expect(wrapper.find('.import-password').exists()).toBe(false)
    expect(ElMessage.success).toHaveBeenCalledWith(t('import.oneClickDoneExisting'))

    const confirm = findButton(wrapper, t('import.confirmBtn'))
    expect(confirm).toBeTruthy()
    await confirm?.trigger('click')
    await flushPromises()
    expect(api().importApply).toHaveBeenCalledWith({
      kind: 'bastion',
      filePath: '/tmp/bastion-1/Xshell.csv',
      privateKeyFile: '/Users/me/.ssh/id_rsa_pum_bastion_1'
    })
    wrapper.unmount()
  })

  it('生成新密钥时显示上传提示，确认导入仍走 privateKeyFile', async () => {
    api().startBastionImport = vi.fn(async () => ({
      ok: true,
      filePath: '/tmp/bastion-2/Xshell.csv',
      privateKeyPath: '/Users/me/.ssh/id_rsa_pum_bastion_2',
      keyMode: 'generated'
    }))
    const wrapper = await mountDialog()
    await wrapper.find('.import-oneclick button').trigger('click')
    await flushPromises()

    expect(wrapper.find('.import-key-note').text()).toContain(t('import.privateKeyGenerated'))
    expect(ElMessage.success).toHaveBeenCalledWith(t('import.oneClickDoneGenerated'))

    await findButton(wrapper, t('import.confirmBtn'))?.trigger('click')
    await flushPromises()
    expect(api().importApply).toHaveBeenCalledWith({
      kind: 'bastion',
      filePath: '/tmp/bastion-2/Xshell.csv',
      privateKeyFile: '/Users/me/.ssh/id_rsa_pum_bastion_2'
    })
    wrapper.unmount()
  })

  it('取消一键导入时仅提示，不改动文件与预览', async () => {
    api().startBastionImport = vi.fn(async () => ({ ok: false, cancelled: true }))
    const wrapper = await mountDialog()
    await wrapper.find('.import-oneclick button').trigger('click')
    await flushPromises()

    expect(api().importPreview).not.toHaveBeenCalled()
    expect(ElMessage.info).toHaveBeenCalledWith(t('import.oneClickCancelled'))
    wrapper.unmount()
  })

  it('失败时展示错误原因', async () => {
    api().startBastionImport = vi.fn(async () => ({
      ok: false,
      error: '未找到“导出透传访问配置”入口'
    }))
    const wrapper = await mountDialog()
    await wrapper.find('.import-oneclick button').trigger('click')
    await flushPromises()

    expect(ElMessage.error).toHaveBeenCalledWith(
      t('import.oneClickFailed', { err: '未找到“导出透传访问配置”入口' })
    )
    wrapper.unmount()
  })

  it('手动选择 CSV 文件仍使用密码导入', async () => {
    api().openFileDialog = vi.fn(async () => '/tmp/manual/Xshell.csv')
    const wrapper = await mountDialog()
    const pick = wrapper.find('.import-file-row button')
    await pick.trigger('click')
    await flushPromises()

    expect(api().importPreview).toHaveBeenCalledWith({
      kind: 'bastion',
      filePath: '/tmp/manual/Xshell.csv'
    })
    expect(wrapper.find('.import-password').exists()).toBe(true)
    expect(wrapper.find('.import-key-info').exists()).toBe(false)

    await wrapper.find('.import-password input').setValue('secret-pass')
    await findButton(wrapper, t('import.confirmBtn'))?.trigger('click')
    await flushPromises()
    expect(api().importApply).toHaveBeenCalledWith({
      kind: 'bastion',
      filePath: '/tmp/manual/Xshell.csv',
      password: 'secret-pass'
    })
    wrapper.unmount()
  })

  it('模板导入模式可下载 CSV 模板', async () => {
    const wrapper = await mountDialog()
    await wrapper.findAll('.import-kind-card')[1].trigger('click')
    await flushPromises()

    const download = wrapper.find('.import-template-download')
    expect(download.exists()).toBe(true)
    expect(download.text()).toContain(t('import.downloadTemplate'))

    await download.trigger('click')
    await flushPromises()
    expect(api().downloadImportTemplate).toHaveBeenCalledTimes(1)
    expect(ElMessage.success).toHaveBeenCalledWith(t('import.templateSaved'))
    wrapper.unmount()
  })
})
