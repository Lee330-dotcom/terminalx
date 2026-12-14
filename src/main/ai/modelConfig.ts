import { CredentialVault } from '../store/credentialVault'
import { SettingsStore } from '../store/settingsStore'
import { AI_KEY_ID } from './aiService'

export interface ResolvedModelConfig {
  baseUrl: string
  model: string
  apiKey: string
}

export async function resolveModelConfig(deps: {
  settings: SettingsStore
  vault: CredentialVault
}): Promise<ResolvedModelConfig> {
  const settings = await deps.settings.get()
  const secret = await deps.vault.get(AI_KEY_ID)
  const apiKey = secret?.apiKey ?? ''
  const baseUrl = settings.aiBaseUrl.trim()
  const model = settings.aiModel.trim()
  const missing: string[] = []
  if (!baseUrl) missing.push('服务地址')
  if (!model) missing.push('模型名')
  if (!apiKey) missing.push('API Key（输入后需点击保存）')
  if (missing.length > 0) {
    throw new Error(`AI 配置不完整，缺少：${missing.join('、')}`)
  }
  return { baseUrl, model, apiKey }
}
