// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://pum.haier.net/shterm/"}
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  pageClickByText,
  pageClickDialogButton,
  pageClickTopRightButton,
  pageFillKeyForm,
  pageHasText,
  pageHideHint,
  pageKeyFormState,
  pageKeyPageState,
  pageLoginState,
  pageShowHint
} from '../bastionPage'

function stubRect(
  el: Element,
  rect: { left?: number; top?: number; width?: number; height?: number } = {}
): Element {
  const left = rect.left ?? 0
  const top = rect.top ?? 0
  const width = rect.width ?? 100
  const height = rect.height ?? 20
  ;(el as HTMLElement).getBoundingClientRect = () =>
    ({
      x: left,
      y: top,
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({})
    }) as DOMRect
  return el
}

function showAll(root: ParentNode = document): void {
  root.querySelectorAll('*').forEach((el) => stubRect(el))
}

beforeEach(() => {
  document.body.innerHTML = ''
  document.body.removeAttribute('style')
})

describe('pageClickByText', () => {
  it('点击整段文本匹配且可见的节点，跳过隐藏/禁用节点', () => {
    document.body.innerHTML = `
      <div>
        <button id="new"><span>新建</span></button>
        <button id="hidden" style="display:none">保存</button>
        <button id="disabled" disabled>删除</button>
      </div>`
    showAll()
    const onNew = vi.fn()
    const onHidden = vi.fn()
    const onDisabled = vi.fn()
    document.querySelector('#new')!.addEventListener('click', onNew)
    document.querySelector('#hidden')!.addEventListener('click', onHidden)
    document.querySelector('#disabled')!.addEventListener('click', onDisabled)
    expect(pageClickByText('新建')).toBe(true)
    expect(onNew).toHaveBeenCalledTimes(1)
    expect(pageClickByText('保存')).toBe(false)
    expect(onHidden).not.toHaveBeenCalled()
    expect(pageClickByText('删除')).toBe(false)
    expect(onDisabled).not.toHaveBeenCalled()
  })

  it('支持包含匹配，且优先命中文本最短的叶子节点', () => {
    document.body.innerHTML = `
      <div id="outer"><div id="inner">导出透传访问配置</div><span>其他</span></div>`
    showAll()
    const onInner = vi.fn()
    document.querySelector('#inner')!.addEventListener('click', onInner)
    expect(pageClickByText('导出透传', { exact: false })).toBe(true)
    expect(onInner).toHaveBeenCalledTimes(1)
  })

  it('支持从列表里按顺序命中候选文案', () => {
    document.body.innerHTML = `<div><button>新增密钥</button><button>新建</button></div>`
    showAll()
    const onNew = vi.fn()
    const buttons = document.querySelectorAll('button')
    buttons[1].addEventListener('click', onNew)
    expect(pageClickByText(['新建', '新增密钥'])).toBe(true)
    expect(onNew).toHaveBeenCalledTimes(1)
  })
})

describe('pageHasText', () => {
  it('按可见文本判断是否包含指定文案', () => {
    document.body.innerHTML = `<div id="toast">添加成功</div><div style="display:none">旧错误</div>`
    showAll()
    expect(pageHasText(['添加成功'], false)).toBe(true)
    expect(pageHasText(['旧错误'], false)).toBe(false)
    expect(pageHasText(['添加成功'], true)).toBe(true)
    expect(pageHasText(['添加'], true)).toBe(false)
  })
})

describe('pageLoginState', () => {
  it('登录表单可见时判定未登录', () => {
    document.body.innerHTML = `
      <form id="loginForm">
        <input id="inputUserName" />
        <input id="inputPassword" type="password" />
      </form>`
    showAll()
    expect(pageLoginState()).toBe('login')
  })

  it('登录表单消失且出现顶部栏文案时判定已登录', () => {
    document.body.innerHTML = `<header><span>账号设置</span><span>退出</span></header>`
    showAll()
    expect(pageLoginState()).toBe('logged-in')
  })

  it('隐藏的登录表单不阻止判定已登录', () => {
    document.body.innerHTML = `
      <form id="loginForm" style="display:none"><input type="password" /></form>
      <div>运维审计</div>`
    showAll()
    expect(pageLoginState()).toBe('logged-in')
  })

  it('统一身份认证等中间验证页面判定为未登录', () => {
    document.body.innerHTML = `
      <div>Haier IT 海尔集团统一身份认证</div>
      <div>为了您的账号安全，需要验证您的身份</div>
      <div>帮助中心 密码 验证码 扫码 人脸 快速登录 重置密码</div>
      <button>密码</button><button>验证码</button><button>扫码</button><button>人脸</button>
      <a href="#">帮助</a><a href="#">中/En</a>`
    showAll()
    expect(pageLoginState()).toBe('login')
  })
})

describe('pageShowHint / pageHideHint', () => {
  it('注入和移除顶部提示条', () => {
    pageShowHint('请登录堡垒机')
    const el = document.querySelector('#terminalx-bastion-hint')
    expect(el?.textContent).toBe('请登录堡垒机')
    pageShowHint('请登录堡垒机，登录后将自动继续导入')
    expect(document.querySelectorAll('#terminalx-bastion-hint')).toHaveLength(1)
    pageHideHint()
    expect(document.querySelector('#terminalx-bastion-hint')).toBeNull()
  })
})

describe('pageClickTopRightButton', () => {
  it('按右侧位置从右往左取第二个按钮并触发点击', () => {
    document.body.innerHTML = `<header>
      <button id="b1">A</button>
      <button id="b2">B</button>
      <button id="b3">C</button>
    </header>`
    const b1 = document.querySelector('#b1')!
    const b2 = document.querySelector('#b2')!
    const b3 = document.querySelector('#b3')!
    stubRect(document.querySelector('header')!)
    stubRect(b1, { left: 780, top: 10, width: 20, height: 20 })
    stubRect(b2, { left: 880, top: 10, width: 20, height: 20 })
    stubRect(b3, { left: 980, top: 10, width: 20, height: 20 })
    const onB2 = vi.fn()
    b2.addEventListener('click', onB2)
    expect(pageClickTopRightButton(2)).toBe(true)
    expect(onB2).toHaveBeenCalledTimes(1)
  })

  it('右上角无可点击元素时返回 false', () => {
    document.body.innerHTML = `<div>空</div>`
    showAll()
    expect(pageClickTopRightButton(2)).toBe(false)
  })
})

describe('pageKeyPageState', () => {
  it('无密钥列表时判定为空且存在新建按钮', () => {
    document.body.innerHTML = `
      <h2>密钥管理</h2>
      <button id="add">新建</button>
      <table><tbody><tr><td>暂无数据</td></tr></tbody></table>`
    showAll()
    const state = pageKeyPageState()
    expect(state.onPage).toBe(true)
    expect(state.hasKeys).toBe(false)
    expect(state.empty).toBe(true)
    expect(state.hasAddButton).toBe(true)
  })

  it('列表存在密钥材料或操作按钮时判定已有密钥', () => {
    document.body.innerHTML = `
      <h2>密钥管理</h2>
      <table><tbody>
        <tr><td>terminalx</td><td>ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ</td><td><button>删除密钥串</button></td></tr>
      </tbody></table>`
    showAll()
    const state = pageKeyPageState()
    expect(state.onPage).toBe(true)
    expect(state.hasKeys).toBe(true)
    expect(state.empty).toBe(false)
  })

  it('指纹信息同样视为已有密钥', () => {
    document.body.innerHTML = `<h2>密钥管理</h2><div>SHA256:abcdefghijklmnopqrstuvwxyz123456</div>`
    showAll()
    expect(pageKeyPageState().hasKeys).toBe(true)
  })
})

describe('pageFillKeyForm / pageKeyFormState / pageClickDialogButton', () => {
  function renderDialog(): {
    dialog: Element
    title: HTMLInputElement
    textarea: HTMLTextAreaElement
    save: HTMLButtonElement
  } {
    document.body.innerHTML = `
      <div class="modal-dialog">
        <div class="form-group"><label>标题</label><input id="title" type="text" /></div>
        <div class="form-group">
          <label>密钥串</label>
          <textarea id="key" placeholder="请将以[ssh-rsa]开头的密钥串粘贴至此文本区域中"></textarea>
        </div>
        <button id="save">增加</button>
        <button id="cancel">取消</button>
      </div>`
    showAll()
    return {
      dialog: document.querySelector('.modal-dialog')!,
      title: document.querySelector('#title') as HTMLInputElement,
      textarea: document.querySelector('#key') as HTMLTextAreaElement,
      save: document.querySelector('#save') as HTMLButtonElement
    }
  }

  it('填写标题与密钥串并触发 input/change 事件', () => {
    const { title, textarea } = renderDialog()
    const onInput = vi.fn()
    const onChange = vi.fn()
    textarea.addEventListener('input', onInput)
    textarea.addEventListener('change', onChange)
    const result = pageFillKeyForm(
      'ssh-rsa AAAAB3NzaC1yc2EAAA terminalx@pum',
      'terminalx-bastion-1'
    )
    expect(result).toEqual({ title: true, key: true })
    expect(title.value).toBe('terminalx-bastion-1')
    expect(textarea.value).toBe('ssh-rsa AAAAB3NzaC1yc2EAAA terminalx@pum')
    expect(onInput).toHaveBeenCalled()
    expect(onChange).toHaveBeenCalled()
    expect(pageKeyFormState().open).toBe(true)
  })

  it('已有标题时不覆盖，仍填入密钥串', () => {
    const { title, textarea } = renderDialog()
    title.value = 'existing-title'
    const result = pageFillKeyForm('ssh-rsa AAAAB3NzaC1yc2EAAA terminalx@pum', 'new-title')
    expect(result).toEqual({ title: true, key: true })
    expect(title.value).toBe('existing-title')
    expect(textarea.value).toContain('ssh-rsa')
  })

  it('弹窗隐藏后表单状态为关闭', () => {
    const { dialog } = renderDialog()
    ;(dialog as HTMLElement).style.display = 'none'
    expect(pageKeyFormState().open).toBe(false)
  })

  it('优先点击弹窗内的提交按钮', () => {
    const { save } = renderDialog()
    const onSave = vi.fn()
    save.addEventListener('click', onSave)
    expect(pageClickDialogButton(['增加', '保存'])).toBe(true)
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('弹窗内没有匹配按钮时不误点页面其他位置', () => {
    document.body.innerHTML = `
      <button id="page-btn">保存</button>
      <div class="modal-dialog"><button id="cancel">取消</button></div>`
    showAll()
    const onPage = vi.fn()
    document.querySelector('#page-btn')!.addEventListener('click', onPage)
    expect(pageClickDialogButton(['保存'])).toBe(false)
    expect(onPage).not.toHaveBeenCalled()
  })
})
