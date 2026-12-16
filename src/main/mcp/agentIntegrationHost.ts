import { app, shell } from 'electron'
import { existsSync } from 'fs'
import { mkdir, readFile, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { dirname } from 'path'
import {
  McpAgentApplyResult,
  McpAgentPreview,
  McpAgentToolId,
  McpAgentToolInfo
} from '@shared/types'
import {
  AGENT_TOOL_NAMES,
  AgentDetectDeps,
  McpEndpoint,
  McpFileMergeResult,
  agentConfigPaths,
  agentToolMethod,
  buildCursorDeeplink,
  buildGeminiEntry,
  buildQoderDeeplink,
  buildServerUrlEntry,
  buildVsCodeDeeplink,
  detectAgentTools,
  isMcpAgentToolId,
  mergeCodexToml,
  mergeMcpJson,
  mergeMcpJsonEntry
} from './agentIntegration'

interface FileTarget {
  path: string
  merge: (existing: string | null, endpoint: McpEndpoint) => McpFileMergeResult
}

function hostDetectDeps(): AgentDetectDeps {
  return {
    protocolApp: (scheme) => app.getApplicationNameForProtocol(scheme),
    exists: (path) => existsSync(path),
    home: homedir(),
    platform: process.platform,
    env: process.env
  }
}

export function listMcpAgentTools(): McpAgentToolInfo[] {
  return detectAgentTools(hostDetectDeps())
}

function fileTargetFor(toolId: McpAgentToolId): FileTarget | null {
  const paths = agentConfigPaths(homedir(), process.platform, process.env)
  switch (toolId) {
    case 'trae':
      return {
        path: paths.trae,
        merge: (existing, endpoint) => mergeMcpJson(existing, endpoint, { includeType: false })
      }
    case 'claude-code':
      return {
        path: paths.claudeCode,
        merge: (existing, endpoint) => mergeMcpJson(existing, endpoint)
      }
    case 'codex':
      return { path: paths.codex, merge: mergeCodexToml }
    case 'workbuddy':
      return {
        path: paths.workbuddy,
        merge: (existing, endpoint) => mergeMcpJson(existing, endpoint)
      }
    case 'gemini':
      return {
        path: paths.gemini,
        merge: (existing, endpoint) => mergeMcpJsonEntry(existing, buildGeminiEntry(endpoint))
      }
    case 'antigravity':
      return {
        path: paths.antigravity,
        merge: (existing, endpoint) => mergeMcpJsonEntry(existing, buildServerUrlEntry(endpoint))
      }
    case 'windsurf':
      return {
        path: paths.windsurf,
        merge: (existing, endpoint) => mergeMcpJsonEntry(existing, buildServerUrlEntry(endpoint))
      }
    default:
      return null
  }
}

async function readExisting(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

function buildDeeplink(toolId: McpAgentToolId, endpoint: McpEndpoint): string {
  switch (toolId) {
    case 'qoder': {
      const scheme = app.getApplicationNameForProtocol('qoder-cn://') ? 'qoder-cn' : 'qoder'
      return buildQoderDeeplink(scheme, endpoint)
    }
    case 'cursor':
      return buildCursorDeeplink(endpoint)
    case 'vscode':
      return buildVsCodeDeeplink(endpoint)
    default:
      throw new Error('不支持的 Agent 工具')
  }
}

export async function previewMcpAgentTool(
  toolId: McpAgentToolId,
  endpoint: McpEndpoint
): Promise<McpAgentPreview> {
  if (!isMcpAgentToolId(toolId)) {
    return { toolId, name: '', method: 'file', conflict: 'none', error: '不支持的 Agent 工具' }
  }
  const name = AGENT_TOOL_NAMES[toolId]
  const method = agentToolMethod(toolId)
  if (method === 'deeplink') {
    return { toolId, name, method, conflict: 'none' }
  }
  const target = fileTargetFor(toolId)
  if (!target) {
    return { toolId, name, method, conflict: 'none', error: '不支持的 Agent 工具' }
  }
  try {
    const existing = await readExisting(target.path)
    const result = target.merge(existing, endpoint)
    return {
      toolId,
      name,
      method,
      targetPath: target.path,
      snippet: result.snippet,
      conflict: result.conflict
    }
  } catch (err) {
    return {
      toolId,
      name,
      method,
      targetPath: target.path,
      conflict: 'none',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function applyMcpAgentTool(
  toolId: McpAgentToolId,
  endpoint: McpEndpoint
): Promise<McpAgentApplyResult> {
  if (!isMcpAgentToolId(toolId)) return { ok: false, error: '不支持的 Agent 工具' }
  try {
    if (agentToolMethod(toolId) === 'deeplink') {
      await shell.openExternal(buildDeeplink(toolId, endpoint))
      return { ok: true }
    }
    const target = fileTargetFor(toolId)
    if (!target) return { ok: false, error: '不支持的 Agent 工具' }
    const existing = await readExisting(target.path)
    const result = target.merge(existing, endpoint)
    if (result.conflict !== 'same') {
      await mkdir(dirname(target.path), { recursive: true })
      await writeFile(target.path, result.content, 'utf8')
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
