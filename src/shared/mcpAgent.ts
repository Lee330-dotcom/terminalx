export const AGENT_MCP_NAME = 'terminalx'

export interface McpEndpoint {
  port: number
  token: string
}

export interface McpHttpEntry {
  type: 'http'
  url: string
  headers: { Authorization: string }
}

export interface McpHttpEntryWithoutType {
  url: string
  headers: { Authorization: string }
}

export function mcpUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`
}

export function buildHttpEntry(endpoint: McpEndpoint): McpHttpEntry {
  return {
    type: 'http',
    url: mcpUrl(endpoint.port),
    headers: { Authorization: `Bearer ${endpoint.token}` }
  }
}

export function buildFullConfigJson(endpoint: McpEndpoint): string {
  return JSON.stringify({ mcpServers: { [AGENT_MCP_NAME]: buildHttpEntry(endpoint) } }, null, 2)
}
