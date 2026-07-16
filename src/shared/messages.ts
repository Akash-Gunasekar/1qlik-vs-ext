// A provider id, e.g. "anthropic", "openai" — sourced from a model catalog entry's id prefix.
export type Provider = string;

export interface ModelCatalogEntry {
  id: string;
  provider: string;
  name: string;
  contextLength: number | null;
  promptPrice: string | null;
  completionPrice: string | null;
  supportsTools: boolean;
  modality: string | null;
}

export type ModeId = 'plan' | 'agent' | 'api-agent' | 'qa-agent' | 'web-agent' | 'mobile-agent' | 'explore';

export interface ModeDef {
  id: ModeId;
  label: string;
  group: 'Modes' | 'Custom Agents';
  placeholder: string;
}

export const MODES: ModeDef[] = [
  { id: 'plan', label: 'Plan', group: 'Modes', placeholder: 'Describe what you want to build…' },
  { id: 'agent', label: 'Agent', group: 'Modes', placeholder: 'Give the agent a task…' },
  { id: 'api-agent', label: 'API Agent', group: 'Modes', placeholder: 'Describe the API to test…' },
  { id: 'qa-agent', label: 'QA Agent', group: 'Modes', placeholder: 'Describe the QA scenario to automate…' },
  { id: 'web-agent', label: 'Web Agent', group: 'Modes', placeholder: 'Describe the web flow or user journey to automate…' },
  { id: 'mobile-agent', label: 'Mobile Agent', group: 'Modes', placeholder: 'Describe the mobile scenario to test…' },
  { id: 'explore', label: 'Explore', group: 'Custom Agents', placeholder: 'Ask 1qlik anything about this project…' },
];

export interface TodoItem {
  text: string;
  status: 'pending' | 'in_progress' | 'done';
}

export interface LogLineData {
  text: string;
  status: 'running' | 'done' | 'error' | 'thought';
  /** Short collapsible-section label — only meaningful for status "thought". */
  title?: string;
  /** Set while a command is running — lets the UI show a kill button. */
  commandId?: string;
  /** Full tool result/response — shown when user clicks the line to expand. */
  result?: string;
}

// Content shapes an assistant reply can take, depending on mode.
export type ChatContent =
  | { kind: 'text'; text: string }
  | { kind: 'steps'; steps: string[] }
  | { kind: 'log'; lines: LogLineData[] }
  | { kind: 'actionText'; lines: LogLineData[]; text: string; todos?: TodoItem[] }
  | { kind: 'list'; title: string; items: string[] };

export interface AutoApproveSettings {
  enableAutoApprove: boolean;
  readProjectFiles: boolean;
  readAllFiles: boolean;
  editProjectFiles: boolean;
  editAllFiles: boolean;
  executeSafeCommands: boolean;
  executeAllCommands: boolean;
  useBrowser: boolean;
  useMcpServers: boolean;
  enableNotifications: boolean;
  maxRequests: number;
}

export const DEFAULT_AUTO_APPROVE: AutoApproveSettings = {
  enableAutoApprove: true,
  readProjectFiles: true,
  readAllFiles: false,
  editProjectFiles: false,
  editAllFiles: false,
  executeSafeCommands: true,
  executeAllCommands: false,
  useBrowser: false,
  useMcpServers: false,
  enableNotifications: false,
  maxRequests: 20,
};

/** Proposal sent to the webview when the agent wants to write a file. */
export interface FileChangeProposal {
  proposalId: string;
  path: string;
  isNew: boolean;
  addedLines: number;
  removedLines: number;
}

// A server entry as written into .1qlik/1qlik_mcp.json — 1qlik's own MCP config,
// separate from VS Code's own mcp.json, so these servers are only used by 1qlik chat.

export interface McpServerConfig {
  type?: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

export interface McpDefaultServer {
  key: string;
  name: string;
  description: string;
  logoLabel: string;
  logoColor: string;
  iconUrl?: string;
  config: McpServerConfig;
}

// Default catalog shown in Settings > MCP. Config values mirror .1qlik/1qlik_mcp.json's format.
export const MCP_DEFAULT_CATALOG: McpDefaultServer[] = [
  {
    key: 'jira',
    name: 'Jira',
    description: 'Atlassian Jira integration via mcp-atlassian — issues, sprints, and comments.',
    logoLabel: 'JR',
    logoColor: '#0052CC',
    iconUrl: 'https://thesvg.org/icons/jira/default.svg',
    config: {
      type: 'stdio',
      command: 'uvx',
      args: ['mcp-atlassian'],
      env: { JIRA_URL: '<your-jira-url e.g. https://your-org.atlassian.net>', JIRA_USERNAME: '<your-atlassian-email>', JIRA_API_TOKEN: '<your-atlassian-api-token>' },
    },
  },
  {
    key: 'xray',
    name: 'Xray',
    description: 'Xray test management integration for Jira.',
    logoLabel: 'XR',
    logoColor: '#DE350B',
    // Streamline Icons "Xray For Jira" glyph (https://streamlinehq.com), embedded as a data URI.
    iconUrl:
      'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIGZpbGw9Im5vbmUiIHZpZXdCb3g9IjAgMCAyNCAyNCIgaWQ9IlhyYXktRm9yLUppcmEtLVN0cmVhbWxpbmUtU3ZnLUxvZ29zIiBoZWlnaHQ9IjI0IiB3aWR0aD0iMjQiPgogIDxkZXNjPgogICAgWHJheSBGb3IgSmlyYSBTdHJlYW1saW5lIEljb246IGh0dHBzOi8vc3RyZWFtbGluZWhxLmNvbQogIDwvZGVzYz4KICA8cGF0aCBmaWxsPSIjMzFiMzRiIiBkPSJtNC43NTIzNSAxMi4wMDU2MjUgLTIuMjQ5NSAwLjU2MjM3NSAtMS4xMjYzODUgNC4yMTM4TDQuNzUyMzUgMTIuMDA1NjI1WiIgb3BhY2l0eT0iLjUiIHN0cm9rZS13aWR0aD0iMC4yNSI+PC9wYXRoPgogIDxwYXRoIGZpbGw9IiMzMWIzNGIiIGQ9Ik00Ljc1MjI3NSAxMi4wMDU3MjUgMC4yNSAxMy4xNDAyVjEwLjMxMzcyNWgzLjM3NTlsMS4xMzQ0NzUgMS42OTAzNzUgLTAuMDA4MSAwLjAwMTYyNVoiIG9wYWNpdHk9Ii44IiBzdHJva2Utd2lkdGg9IjAuMjUiPjwvcGF0aD4KICA8cGF0aCBmaWxsPSIjMzFiMzRiIiBkPSJNMC4yNSAxMC4zMTM3NzV2Mi44MkwzLjYyNTkgNy4yMTgyNSAwLjI1IDEwLjMxMzc3NVoiIHN0cm9rZS13aWR0aD0iMC4yNSI+PC9wYXRoPgogIDxwYXRoIGZpbGw9IiMwMDAwMDAiIGQ9Im03LjI3NTU3NSA5Ljc0NDg3NSAxLjAzNCAxLjQ4MTMgMS4wMzQgLTEuNDgxM2gxLjAyMTA1TDguODU5IDExLjkwMmwxLjY0NSAyLjM1MzI1aC0xLjA0MDVsLTEuMTQ5MDUgLTEuNjEwOTc1IC0xLjEzNDUgMS42MTA5NzVoLTEuMDE0NTVsMS42MjA3IC0yLjMxMjcyNSAtMS41MTY5NzUgLTIuMTk3NjVoMS4wMDY0NVpNMTMuOTY5MDI1IDE0LjI1NTI1bC0wLjc3NjMgLTEuMzI4OTc1Yy0wLjA1Mzk3NSAwLjAwMzI1IC0wLjEwODEgMC4wMDMyNSAtMC4xNjIwNzUgMGgtMS4wMDgwNzV2MS4zMjg5NzVoLTAuODY1NDVWOS43NDQ4NzVoMS44NzM1MjVjMS4xNjIwMjUgMCAxLjgyNDkgMC41NTkxMjUgMS44MjQ5IDEuNTUyNjI1IDAgMC43MDk4NSAtMC4zMTQ0MjUgMS4yMTcxMjUgLTAuODkzIDEuNDU4NjI1bDAuOTg4NjI1IDEuNDk5MTI1aC0wLjk4MjE1Wm0tMS45NDQ4MjUgLTIuMDkyM2gxLjAxMjkyNWMwLjY0ODI3NSAwIDEuMDAxNiAtMC4yNzU1MjUgMS4wMDE2IC0wLjg0Mjc3NSAwIC0wLjU2NzIyNSAtMC4zNTk4IC0wLjgyNDkyNSAtMS4wMDE2IC0wLjgyNDkyNWgtMS4wMTQ1NXYxLjY2OTNsMC4wMDE2MjUgLTAuMDAxNlptNi44MzYwNzUgMS4xMzQ0NzVoLTIuMjAwOWwtMC4zOTg3IDAuOTU3ODI1aC0wLjg4OTc1bDEuOTc3MjUgLTQuNTEwMzc1aDAuODkxMzc1bDEuOTQ4MDc1IDQuNTEwMzc1aC0wLjkyNTQyNWwtMC40MDE5MjUgLTAuOTU3ODI1Wm0tMC4zMDc5MjUgLTAuNzQyMjc1IC0wLjc4NDQyNSAtMS45MDI3IC0wLjgxMDM1IDEuODk3ODI1IDEuNTk0Nzc1IDAuMDA0ODc1Wm0zLjU2NTUgMC4yMTM5MjV2MS40ODYxNzVoLTAuODYwNTc1di0xLjQ0NDAyNWwtMS42NzkwNSAtMy4wNjYzNWgwLjg3MzU1bDEuMjI1MjUgMi4xMTk4NSAxLjIwNzQyNSAtMi4xMTk4NWgwLjg2NTQ1bC0xLjYzMjA1IDMuMDI0MloiIHN0cm9rZS13aWR0aD0iMC4yNSI+PC9wYXRoPgo8L3N2Zz4=',
    config: {
      type: 'stdio',
      command: 'python',
      args: ['c:\\Users\\akash.gunasekar\\Downloads\\Function Tools\\xray_mcp_server.py'],
      env: { XRAY_CLIENT_ID: '<your-xray-client-id>', XRAY_CLIENT_SECRET: '<your-xray-client-secret>' },
    },
  },
  {
    key: 'playwright',
    name: 'Playwright',
    description: 'Browser automation and end-to-end testing via Playwright MCP.',
    logoLabel: 'PW',
    logoColor: '#2EAD33',
    iconUrl: 'https://thesvg.org/icons/playwright/default.svg',
    config: {
      command: 'npx',
      args: ['@playwright/mcp@latest'],
    },
  },
  {
    key: 'filesystem',
    name: 'Filesystem',
    description: 'Read and write files within an allowed directory, via the official MCP reference server.',
    logoLabel: 'FS',
    logoColor: '#6e7681',
    config: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
    },
  },
  {
    key: 'sandbox',
    name: 'Sandbox',
    description: 'Run arbitrary JavaScript inside disposable Docker containers (requires Docker running locally).',
    logoLabel: 'SB',
    logoColor: '#455A64',
    config: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'node-code-sandbox-mcp'],
    },
  },
];

/** Which agent tools are active for a given chat session. */
export interface ToolsConfig {
  /** Built-in tool names that are turned OFF (empty = all on). */
  disabledBuiltins: string[];
  /** MCP server keys that are turned OFF (empty = all on). */
  disabledMcpServers: string[];
  /** Per-server tool names that are turned OFF. Key = serverKey, value = raw MCP tool names. */
  disabledMcpTools: Record<string, string[]>;
}

/** One day of aggregated token usage for a model. */
export interface UsageEntry {
  date: string;        // "YYYY-MM-DD"
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  requests: number;
}

// Webview -> Extension
export type OutboundMessage =
  | { type: 'sendMessage'; requestId: string; mode: ModeId; text: string; toolsConfig?: ToolsConfig }
  | { type: 'getMcpServers'; requestId: string }
  | { type: 'getMcpServerTools'; requestId: string; serverKey: string }
  | { type: 'getSettings'; requestId: string }
  | { type: 'getModelCatalog'; requestId: string }
  | { type: 'saveApiKey'; requestId: string; provider: Provider; apiKey: string }
  | { type: 'saveEndpoint'; requestId: string; provider: string; endpoint: string; target: 'workspace' | 'global' }
  | { type: 'providerChanged'; requestId: string; provider: Provider; model: string; target: 'workspace' | 'global' }
  | { type: 'setAutoApprove'; requestId: string; settings: AutoApproveSettings; target: 'workspace' | 'global' }
  | { type: 'mcpGetInstalled'; requestId: string }
  | { type: 'mcpInstall'; requestId: string; key: string; config: McpServerConfig }
  | { type: 'mcpUninstall'; requestId: string; key: string }
  | { type: 'mcpOpenConfig'; requestId: string }
  | { type: 'permissionResponse'; permId: string; allow: boolean }
  | { type: 'fileChangeResponse'; proposalId: string; accept: boolean }
  | { type: 'killCommand'; commandId: string }
  | { type: 'stopRequest' }
  | { type: 'getUsage'; requestId: string }
  | { type: 'webviewReady' };

// Extension -> Webview
export type InboundMessage =
  | { type: 'messageUpdate'; requestId: string; content: ChatContent; done: boolean; model?: string; usage?: { inputTokens: number; outputTokens: number } }
  | {
      type: 'settingsData';
      requestId: string;
      provider: Provider;
      model: string;
      endpoint: string;
      hasApiKey: boolean;
      autoApprove: AutoApproveSettings;
    }
  | { type: 'modelCatalog'; requestId: string; models: ModelCatalogEntry[] }
  | { type: 'saveApiKeyResult'; requestId: string; ok: boolean; error?: string }
  | { type: 'mcpInstalledKeys'; requestId: string; keys: string[] }
  | { type: 'mcpInstallResult'; requestId: string; ok: boolean; key: string; error?: string }
  | { type: 'mcpUninstallResult'; requestId: string; ok: boolean; key: string; error?: string }
  | { type: 'permissionRequest'; permId: string; action: 'read' | 'write' | 'run'; detail: string }
  | { type: 'fileChangeProposal'; proposal: FileChangeProposal }
  | { type: 'activeFileChanged'; fileName: string | null; relativePath: string | null }
  | { type: 'mcpServersData'; requestId: string; keys: string[] }
  | { type: 'mcpServerToolsData'; requestId: string; serverKey: string; tools: Array<{ name: string; description: string }> }
  | { type: 'usageData'; requestId: string; entries: UsageEntry[] }
  | { type: 'error'; requestId?: string; message: string };
