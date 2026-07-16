/**
 * agentRuntime.ts — real autonomous agent loop for 1qlik.
 *
 * Implements:
 *   - OpenRouter function-calling (tools: read_file, list_directory, write_file, run_command)
 *   - VS Code workspace file I/O via vscode.workspace.fs
 *   - Controlled terminal execution via child_process.exec
 *   - Auto-approve integration for each tool action
 *   - Live action-log updates to the chat UI as each step executes
 */

import * as vscode from 'vscode';
import * as cp from 'node:child_process';
import * as path from 'node:path';
import { ChatContent, ModeId, AutoApproveSettings, TodoItem, ToolsConfig } from '../shared/messages';
import { SettingsService } from './settingsService';
import {
  callProvider,
  streamProvider,
  providerRequiresApiKey,
  OAIMessage,
  OAIToolDef,
  OAIToolCall,
  OAIResponse,
} from './providerClients';
import { McpClientService } from './mcpRuntimeService';
import { getMcpServerConfigs } from './mcpConfigService';
import { getModelCatalog } from './modelCatalogService';

// ── Public types ──────────────────────────────────────────────────────────────

export type LogLine = { text: string; status: 'running' | 'done' | 'error' | 'thought'; title?: string; commandId?: string; result?: string };
export type PermissionRequester = (action: 'read' | 'write' | 'run', detail: string) => Promise<boolean>;
export type FileChangeRequester = (path: string, isNew: boolean, addedLines: number, removedLines: number, oldContent: string) => Promise<boolean>;
export type UsageInfo = { inputTokens: number; outputTokens: number };
type ChatUpdate = (content: ChatContent, done: boolean, usage?: UsageInfo) => void;
type Republish = () => void;

// ── Tool definitions exposed to the model ─────────────────────────────────────

const TOOLS: OAIToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'thought',
      description:
        'Share your analysis, reasoning, or plan before taking actions. Call this first to explain what you understand about the task and the steps you intend to take.',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description:
              'A short (3-6 word) label summarising this thinking step, e.g. "technical fix and UX redesign requirements". Shown as a collapsible heading in the UI.',
          },
          content: { type: 'string', description: 'Your analysis or plan in plain text' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_plan',
      description:
        'Create or update your task checklist. Call this once right after your first thought() to lay out the concrete steps you will take, then call it again every time a step starts or finishes so the checklist stays current. Always pass the FULL current list, not just changed items.',
      parameters: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            description: 'The complete, current checklist of steps.',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'Short description of the step' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'done'] },
              },
              required: ['text', 'status'],
            },
          },
        },
        required: ['todos'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read the full text content of a file in the workspace. Returns raw text.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to workspace root (e.g. "src/main.ts")' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description:
        'List files and sub-directories at a given workspace path. Use "." for the workspace root. Returns one entry per line; directories have a trailing "/".',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path relative to workspace root, or "." for root' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description:
        'Create a new file or overwrite an existing file in the workspace with the given content. Parent directories are created automatically.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to workspace root' },
          content: { type: 'string', description: 'Full file content to write' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        'Run a shell command in the workspace root directory and return its stdout and stderr. Use for builds, tests, package installs, and similar tasks. Times out after 30 seconds.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute (e.g. "npm test", "git status")' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description:
        'Persist an important note, decision, finding, or preference to the workspace memory file (.1qlik/memory.md). ' +
        'Call this whenever you learn something worth remembering across sessions: project conventions, recurring patterns, user preferences, resolved issues, key architecture decisions. ' +
        'Each note is appended under a timestamped heading so the history is preserved.',
      parameters: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'The note to save. Be concise but specific — one or a few bullet points.' },
          category: { type: 'string', description: 'Short category label, e.g. "Project Setup", "User Preference", "Architecture", "Issue Resolved".' },
        },
        required: ['note', 'category'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'connect_mcp_server',
      description:
        'Connect to a named MCP server and make its tools available for the rest of this session. ' +
        'Call this BEFORE trying to use any tool from that server. ' +
        'The system prompt lists the available server names. ' +
        'Tools from the connected server will be available starting from your NEXT response.',
      parameters: {
        type: 'object',
        properties: {
          server_name: { type: 'string', description: 'The MCP server name to connect (e.g. "jira", "xray", "playwright").' },
        },
        required: ['server_name'],
      },
    },
  },
  // ── Web search & fetch ─────────────────────────────────────────────────────
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the web for current information. Returns a list of result titles, URLs, and snippets. Use this whenever you need information beyond your training data, recent events, documentation, or live pricing.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query (e.g. "Playwright best practices 2025")' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_webpage',
      description:
        'Fetch the full content of a specific URL and return it as text. Use this to read documentation pages, API references, or any web resource whose URL you already know.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full URL to fetch (e.g. "https://playwright.dev/docs/intro")' },
        },
        required: ['url'],
      },
    },
  },
  // ── Browser tools ──────────────────────────────────────────────────────────
  {
    type: 'function',
    function: {
      name: 'open_browser',
      description: 'Open a URL in the VS Code integrated browser tab so the user can see it. Call this to show a web page inside VS Code.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full URL to open (e.g. "https://example.com")' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_navigate',
      description: 'Navigate the VS Code integrated browser to a new URL. Use after open_browser to move to a different page.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL to navigate to' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_read_page',
      description: 'Fetch the full HTML content of a URL and return it as text. Use to read page structure, extract data, or verify content.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL to read' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_screenshot',
      description: 'Take a full-page screenshot of a URL using Playwright (headless Chromium) and save it as a PNG. Returns the saved file path. Requires Playwright installed in the workspace (npm install playwright).',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL to screenshot' },
          save_path: { type: 'string', description: 'Optional relative path for the PNG file (default: screenshot_<timestamp>.png in workspace root)' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description: 'Navigate to a URL and click an element using Playwright (headless Chromium). Returns the resulting page title and URL. Requires Playwright installed in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL of the page' },
          selector: { type: 'string', description: 'CSS selector or text selector (e.g. "button#submit", "text=Sign In")' },
        },
        required: ['url', 'selector'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description: 'Navigate to a URL and type text into an input element using Playwright (headless Chromium). Requires Playwright installed in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL of the page' },
          selector: { type: 'string', description: 'CSS selector of the input element (e.g. "input[name=email]", "#username")' },
          text: { type: 'string', description: 'Text to type into the element' },
        },
        required: ['url', 'selector', 'text'],
      },
    },
  },
];

// ── Per-mode system prompt fragments ─────────────────────────────────────────

const PLAN_TOOL_GUIDANCE =
  'Right after your first thought(), call update_plan with a short checklist of the concrete steps you will take. ' +
  'Mark the current step "in_progress" and call update_plan again whenever a step starts or finishes. ' +
  'IMPORTANT: before giving your final text answer, call update_plan one last time with every completed step marked "done". ' +
  'Keep the checklist to 3-6 steps.';

const MODE_GUIDANCE: Record<ModeId, string> = {
  plan:
    'Create a clear, numbered implementation plan. Use list_directory and read_file to understand the codebase before suggesting steps. Do NOT make file changes — only plan.',
  agent:
    `Act as an autonomous coding agent. Read the relevant files first, implement the requested changes with write_file, then run tests or a build command with run_command to verify your work. Summarise what was done at the end. ${PLAN_TOOL_GUIDANCE}`,
  'api-agent':
    `Focus on API testing. Read existing test files for conventions, then create or update test files using write_file. Include happy-path, negative, edge-case, and security test cases. ${PLAN_TOOL_GUIDANCE}`,
  'qa-agent':
    `Focus on web UI testing, following a planner -> generator -> healer workflow (mirroring Playwright's own Test Agents, run natively here via tools instead of a separate MCP server):\n` +
    `1. Planner: when a Playwright MCP server is available, drive the browser directly to explore the target flow, then write a concise Markdown test plan to specs/<name>.md (steps, expected outcomes, test data).\n` +
    `2. Generator: turn that plan into a Playwright test file under tests/ using write_file, following existing test conventions in the repo.\n` +
    `3. Healer: run the generated test with run_command; if it fails, inspect the failure/live page, patch the locator or assertion, and re-run until it passes (or report why it can't be fixed).\n` +
    `Prefer driving the browser directly and reporting real pass/fail results over writing scripts you cannot run. If a required detail (like a target URL) is genuinely missing after checking the ticket, workspace, and any linked items, ask the user for that one missing detail instead of repeating analysis. ${PLAN_TOOL_GUIDANCE}`,
  'web-agent':
    `You are a Web Test Agent specialising in browser-based UI automation and defect discovery.\n` +
    `Your primary capabilities:\n` +
    `- Navigate websites and execute real user journeys using the Playwright MCP browser tools.\n` +
    `- Fill forms, click buttons, assert visible text, and validate UI behaviour step-by-step.\n` +
    `- Discover UI defects: broken layouts, missing error messages, accessibility issues, unresponsive controls.\n` +
    `- Generate clean, maintainable automation code (Playwright TypeScript preferred; Cypress or Selenium on request).\n` +
    `- Improve and refine existing automation scripts — fix flaky locators, add missing assertions, improve readability.\n` +
    `- Create synthetic test data sets for form fields, edge cases, and boundary values.\n` +
    `Workflow:\n` +
    `1. Use connect_mcp_server to load 'playwright' tools, then navigate directly to the target URL.\n` +
    `2. Explore the flow interactively, capturing screenshots and noting UI state at each step.\n` +
    `3. Write (or improve) an automation script with write_file using the locators discovered live.\n` +
    `4. Run the script with run_command and fix any failures by inspecting the live page.\n` +
    `5. Report a concise defect list with steps-to-reproduce and severity for any issues found.\n` +
    `Always prefer live browser exploration over guessing locators. Ask only if a URL or credential is genuinely unavailable. ${PLAN_TOOL_GUIDANCE}`,
  'mobile-agent':
    `Focus on mobile testing. Read existing code for context, then create Appium or Detox scripts covering key user flows on Android and iOS. ${PLAN_TOOL_GUIDANCE}`,
  explore:
    'Answer as a concise engineering assistant. Use read_file or list_directory when you need workspace context before answering.',
};

// ── Per-mode MCP tool allowlists ──────────────────────────────────────────────
//
// Defines which tools to expose from each MCP server per mode.
// Values are substrings matched against the raw tool name (case-insensitive OR).
// If a server has no entry for a mode, ALL its tools are exposed.
// If a server key is present but value is [], ALL tools for that server are exposed.
//
// qa-agent needs:
//   jira  → read tickets + write results back (comment, transition, update)
//   xray  → log test execution results
//   playwright → everything (browser automation)
//
// web-agent needs:
//   playwright → everything (live browser control + script generation)
//   jira  → read stories for context, log defects back
//
const MODE_TOOL_ALLOWLIST: Partial<Record<ModeId, Record<string, string[]>>> = {
  'qa-agent': {
    jira: [
      // Read
      'get_issue', 'search', 'get_project_issues', 'get_all_projects',
      'get_project_components', 'get_transitions', 'get_issue_status',
      // Create
      'create_issue', 'batch_create_issues', 'create_issue_link',
      'link_to_epic', 'create_remote_issue_link',
      // Write results back
      'add_comment', 'transition_issue', 'update_issue',
    ],
    xray: [
      'create_test_execution', 'update_test_execution',
      'get_test_run', 'update_test_run', 'get_test_runs',
      'import_execution', 'get_test',
    ],
    // playwright: no filter → all 24 tools included
  },
  'web-agent': {
    jira: [
      // Read context from tickets/stories
      'get_issue', 'search', 'get_project_issues', 'get_all_projects', 'get_transitions',
      // Log defects back
      'create_issue', 'batch_create_issues', 'create_issue_link', 'add_comment', 'update_issue', 'transition_issue',
    ],
    // playwright: no filter → all browser tools included
  },
  'api-agent': {
    jira: [
      'get_issue', 'search', 'get_project_issues', 'get_all_projects',
      'create_issue', 'batch_create_issues', 'create_issue_link',
      'add_comment', 'transition_issue', 'update_issue', 'get_transitions',
    ],
    xray: [],
  },
  'mobile-agent': {
    jira: [
      'get_issue', 'search', 'get_project_issues', 'get_all_projects',
      'create_issue', 'batch_create_issues', 'create_issue_link',
      'add_comment', 'transition_issue', 'update_issue', 'get_transitions',
    ],
    xray: [],
  },
};

/** Filter tools for a given server + mode. Returns filtered list (or all if no filter defined). */
function applyModeToolFilter(tools: OAIToolDef[], serverKey: string, mode: ModeId): OAIToolDef[] {
  const modeFilter = MODE_TOOL_ALLOWLIST[mode];
  if (!modeFilter) return tools;                          // mode has no filter → all tools
  const allowed = modeFilter[serverKey];
  if (!allowed || allowed.length === 0) return tools;    // server has no filter → all tools
  return tools.filter((t) => {
    const rawName = t.function.name.toLowerCase().replace(/^mcp__[^_]+__/, '');
    return allowed.some((kw) => rawName.includes(kw.toLowerCase()));
  });
}

/**
 * Builds the ordered list of models to try for this run: the selected model first,
 * followed by other free, tool-capable models on the same provider (same API key,
 * so no extra configuration is needed). Only kicks in when the selected model is
 * itself free — a deliberately chosen paid model is never swapped automatically.
 */
function buildFallbackChain(selectedModel: string, provider: string): string[] {
  const catalog = getModelCatalog();
  const selectedEntry = catalog.find((m) => m.id === selectedModel);
  const isFree = !!selectedEntry && Number(selectedEntry.promptPrice) === 0 && Number(selectedEntry.completionPrice) === 0;
  if (!isFree) return [selectedModel];
  const freeSiblings = catalog
    .filter((m) => m.provider === provider && m.supportsTools && m.id !== selectedModel
      && Number(m.promptPrice) === 0 && Number(m.completionPrice) === 0)
    .map((m) => m.id);
  return [selectedModel, ...freeSiblings];
}

// ── AgentRuntime ──────────────────────────────────────────────────────────────

export class AgentRuntime {
  constructor(private readonly settingsService: SettingsService) {}

  /** Running command processes, keyed by commandId. Used by killCommand(). */
  private readonly _procs = new Map<string, cp.ChildProcess>();

  /** AbortController for the currently active LLM stream. */
  private _abortController: AbortController | null = null;

  /** Kill a running shell command by id (sent from the webview kill button). */
  killCommand(commandId: string): void {
    const proc = this._procs.get(commandId);
    if (proc) { try { proc.kill(); } catch { /* ignore */ } }
  }

  /** Cancel the current LLM stream and kill any running shell processes. */
  stopCurrentRun(): void {
    this._abortController?.abort();
    for (const proc of this._procs.values()) {
      try { proc.kill(); } catch { /* ignore */ }
    }
    this._procs.clear();
  }
  async run(mode: ModeId, userText: string, onUpdate: ChatUpdate, askPermission: PermissionRequester, askFileChange: FileChangeRequester, toolsConfig?: ToolsConfig): Promise<void> {
    const lines: LogLine[] = [];
    const todos: TodoItem[] = [];
    let latestText = '';
    let totalInputTokens = 0;
    let totalOutputTokens = 0;

    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri;

    const republish: Republish = () =>
      onUpdate({ kind: 'actionText', lines: [...lines], text: latestText, todos: [...todos] }, false);

    const finish = (text: string): void => {
      latestText = text;
      // Force every todo to "done" so the checklist always reflects completion
      todos.forEach((t) => { t.status = 'done'; });
      const usage: UsageInfo | undefined = totalInputTokens > 0 ? { inputTokens: totalInputTokens, outputTokens: totalOutputTokens } : undefined;
      onUpdate({ kind: 'actionText', lines: [...lines], text, todos: [...todos] }, true, usage);
      // Persist this exchange to the conversation buffer (fire-and-forget)
      void this._saveTurnToHistory(workspaceRoot, mode, userText, text);
    };

    const addLine = (text: string): number => {
      lines.push({ text, status: 'running' });
      republish();
      return lines.length - 1;
    };

    const doneLine = (i: number): void => {
      lines[i].status = 'done';
      republish();
    };

    const errLine = (i: number, detail?: string): void => {
      lines[i].status = 'error';
      if (detail) lines[i].text += ` — ${detail}`;
      republish();
    };

    // ── 1. Configuration checks (silent — no log clutter) ──

    const { provider, model: selectedModel } = this.settingsService.getProviderAndModel();
    if (!selectedModel) {
      finish('Choose a model in Settings › Model before starting a chat.');
      return;
    }
    // `model` is mutable so a failed free-tier model can fall back to another
    // free model on the same provider (see buildFallbackChain / the catch block below).
    let model = selectedModel;

    const apiKey = (await this.settingsService.getApiKey(provider)) ?? '';
    if (!apiKey && providerRequiresApiKey(provider)) {
      finish(`Add an API key for ${provider} in Settings › Model before starting a chat.`);
      return;
    }
    const providerEndpoint = this.settingsService.getEndpoint(provider);
    // Only auto-fallback when the selected model is itself free — never silently
    // swap a paid model the user deliberately chose for a different one.
    const fallbackChain = buildFallbackChain(model, provider);
    const attemptedModels: string[] = [];

    // ── 2. Initial messages ──

    const autoApprove = this.settingsService.getAutoApprove();

    // ── Load persistent memory (explicit project notes saved by save_memory()) ──
    let memoryContent = '';
    if (workspaceRoot) {
      try {
        const memUri = vscode.Uri.joinPath(workspaceRoot, '.1qlik', 'memory.md');
        const bytes = await vscode.workspace.fs.readFile(memUri);
        memoryContent = Buffer.from(bytes).toString('utf8').trim();
      } catch {
        // No memory file yet — that's fine.
      }
    }

    // ── Load conversation buffer memory (last N turns) ──
    const historyTurns = await this._loadChatHistory(workspaceRoot);

    // ── Load MCP config: register all servers as pending (on-demand connect) ──
    // No server is connected upfront. The agent calls connect_mcp_server() when
    // it decides it needs a specific server. This keeps the tool list well under
    // the API limit of 128 tools regardless of how many servers are configured.
    const mcpClient = new McpClientService();
    const availableServerNames: string[] = [];
    if (workspaceRoot) {
      const serverConfigs = await getMcpServerConfigs();
      for (const [serverKey, config] of Object.entries(serverConfigs)) {
        if (toolsConfig?.disabledMcpServers.includes(serverKey)) continue;
        mcpClient.registerPending(serverKey, config, workspaceRoot.fsPath);
        availableServerNames.push(serverKey);
      }
    }

    // ── Tool budget ───────────────────────────────────────────────────────────
    // Filter built-in tools based on toolsConfig
    const enabledBuiltins = toolsConfig?.disabledBuiltins.length
      ? TOOLS.filter((t) => !toolsConfig.disabledBuiltins.includes(t.function.name))
      : TOOLS;
    // allTools is a let so connect_mcp_server() can push new tools mid-session
    let allTools: OAIToolDef[] = [...enabledBuiltins];

    const messages: OAIMessage[] = [
      {
        role: 'system',
        content: [
          'You are 1qlik, an AI assistant for SDLC testing and engineering workflows embedded in VS Code.',
          workspaceRoot ? `Workspace root: ${workspaceRoot.fsPath}` : 'No workspace folder is currently open.',
          `Active mode: ${mode}`,
          'If the user\'s message is a greeting, small talk, or general chat with no concrete task specified (e.g. "hey", "hi", "thanks", "what can you do"), just reply briefly in plain text and ask what they would like help with. Do NOT call thought(), update_plan, list_directory, read_file, write_file, run_command, save_memory, or connect_mcp_server for a message like that — every instruction below about exploring the workspace, planning, or saving memory only applies once the user has described an actual task.',
          MODE_GUIDANCE[mode],
          availableServerNames.length
            ? `Available MCP servers (call connect_mcp_server() before using any tool from a server): ${availableServerNames.join(', ')}.`
            : 'No MCP servers are configured.',
          'Connect only the server(s) you actually need for the task — this keeps the tool list small and avoids API limits.',
          'Once the user has described a concrete task, always start by listing or reading relevant workspace files before making changes.',
          'For an actual task, call thought() first to explain your understanding and the steps you plan to take.',
          'If you called update_plan, you MUST call it one final time before your last answer to mark all finished steps as "done".',
          'You have a limited number of turns. Do not spend turns repeating analysis or restating what you already know — move directly to using the available tools (including MCP tools) to gather data and execute the task.',
          'When a run_command call fails or exits with a non-zero code, read the full error output returned by the tool, diagnose the root cause, fix it (e.g. edit the relevant file, install a missing dependency, correct a path), and re-run the command automatically — do NOT stop and ask the user unless the fix genuinely requires information only they can provide.',
          'If an MCP server fails to connect or times out, report the failure and its likely cause (e.g. missing credentials in .1qlik/1qlik_mcp.json) — do NOT work around it by writing or running ad hoc scripts that reimplement the server, and NEVER copy secrets/API tokens/passwords into run_command shell strings or written files.',
          'Use save_memory() to persist important project conventions, user preferences, resolved issues, or architectural decisions that should persist across sessions. Conversation history is preserved automatically.',
          'After completing actions, write a clear summary of what was done and what changed.',
          ...(memoryContent ? [`\n--- PROJECT NOTES (from save_memory) ---\n${memoryContent}\n--- END NOTES ---`] : []),
        ].join('\n'),
      },
      // ── Conversation buffer memory: inject previous turns as real messages ──
      ...historyTurns,
      { role: 'user', content: userText },
    ];

    // ── 3. Agent loop ──

    this._abortController = new AbortController();
    const { signal } = this._abortController;

    try {
    const MAX_TURNS = 100;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      // Show Analyzing… only on the first turn while waiting for the model
      const analyzingIdx = turn === 0 ? addLine('Analyzing…') : -1;
      // Clear any previous streaming text before this turn
      latestText = '';

      let response: OAIResponse;
      try {
        response = await streamProvider(apiKey, model, messages, allTools, (delta) => {
          latestText += delta;
          if (analyzingIdx >= 0) doneLine(analyzingIdx);
          republish();
        }, signal, providerEndpoint);
      } catch (err) {
        if (analyzingIdx >= 0) doneLine(analyzingIdx);
        if ((err as Error).name === 'AbortError') {
          finish(latestText.trim() || 'Stopped.');
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        if (analyzingIdx >= 0) errLine(analyzingIdx, message);
        attemptedModels.push(model);
        // Auth/config problems would fail identically on any other model for this
        // provider, so don't waste attempts retrying those.
        const isAuthIssue = /api key|unauthorized|401\b|forbidden|403\b/i.test(message);
        const nextModel = isAuthIssue ? undefined : fallbackChain.find((m) => !attemptedModels.includes(m));
        if (nextModel) {
          addLine(`"${model}" failed — retrying with fallback model "${nextModel}"…`);
          model = nextModel;
          turn--; // retry without spending a turn from the budget
          continue;
        }
        const triedNote = attemptedModels.length > 1 ? ` (tried: ${attemptedModels.join(', ')})` : '';
        finish(`Request failed: ${message}${triedNote}`);
        return;
      }
      if (analyzingIdx >= 0) doneLine(analyzingIdx);
      totalInputTokens += response.usage?.prompt_tokens ?? 0;
      totalOutputTokens += response.usage?.completion_tokens ?? 0;

      const choice = response.choices?.[0];
      const msg = choice?.message;

      if (!msg) {
        finish('Model returned an empty response. Check your model and API key in Settings › Model.');
        return;
      }

      // Append assistant turn to conversation history
      messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls });

      // No tool calls → final text answer
      if (!msg.tool_calls || msg.tool_calls.length === 0) {
        finish(msg.content?.trim() ?? '');
        return;
      }

      // Execute each requested tool and feed results back
      for (const call of msg.tool_calls) {
        const logsBefore = lines.length;
        const result = await this.executeTool(call, workspaceRoot, mode, autoApprove, askPermission, askFileChange, lines, todos, republish, mcpClient, allTools, (newTools) => { allTools = newTools; });
        // Attach the result to the last log line added by this tool call so the UI can show it
        const lastLogIdx = lines.length - 1;
        if (lastLogIdx >= logsBefore && result && result !== 'ok' && lines[lastLogIdx].status !== 'thought') {
          lines[lastLogIdx].result = result.length > 8000 ? result.slice(0, 8000) + '\n…(truncated)' : result;
          republish();
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: result });
      }
    }

    finish(
      'The maximum number of action steps was reached. The task may be incomplete — review the action log above and continue if needed.'
    );
    } finally {
      mcpClient.disposeAll();
      this._abortController = null;
    }
  }

  // ── Tool dispatch ─────────────────────────────────────────────────────────

  private async executeTool(
    call: OAIToolCall,
    root: vscode.Uri | undefined,
    mode: ModeId,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    askFileChange: FileChangeRequester,
    lines: LogLine[],
    todos: TodoItem[],
    republish: Republish,
    mcpClient: McpClientService,
    allTools: OAIToolDef[],
    setAllTools: (t: OAIToolDef[]) => void
  ): Promise<string> {

    let args: Record<string, unknown>;
    try {
      args = JSON.parse(call.function.arguments) as Record<string, unknown>;
    } catch {
      return 'Error: tool arguments are not valid JSON.';
    }

    // ── MCP tool dispatch ──
    if (mcpClient.isMcpTool(call.function.name)) {
      const label = mcpClient.toolLabel(call.function.name);
      const logIdx = lines.length;
      lines.push({ text: `Calling: ${label}`, status: 'running' });
      republish();
      try {
        const result = await mcpClient.callTool(call.function.name, args);
        lines[logIdx].status = 'done';
        republish();
        return result;
      } catch (err) {
        lines[logIdx].status = 'error';
        lines[logIdx].text += ` — ${err instanceof Error ? err.message : String(err)}`;
        republish();
        return `Error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    switch (call.function.name) {
      case 'thought': {
        // Show the model's reasoning/planning as a visible, collapsible thought line
        const title = args['title'] ? String(args['title']) : undefined;
        lines.push({ text: String(args['content'] ?? ''), status: 'thought', title });
        republish();
        return 'ok';
      }
      case 'update_plan': {
        const raw = Array.isArray(args['todos']) ? (args['todos'] as unknown[]) : [];
        const toStatus = (s: unknown): TodoItem['status'] =>
          s === 'in_progress' || s === 'done' ? s : 'pending';
        const next: TodoItem[] = raw
          .filter((t): t is Record<string, unknown> => typeof t === 'object' && t !== null)
          .map((t) => ({ text: String(t['text'] ?? ''), status: toStatus(t['status']) }))
          .filter((t) => t.text.length > 0);
        todos.length = 0;
        todos.push(...next);
        republish();
        return 'ok';
      }
      case 'read_file':
        return this.toolReadFile(String(args['path'] ?? ''), root, ap, askPermission, lines, republish);
      case 'list_directory':
        return this.toolListDir(String(args['path'] ?? '.'), root, ap, askPermission, lines, republish);
      case 'write_file':
        return this.toolWriteFile(String(args['path'] ?? ''), String(args['content'] ?? ''), root, ap, askPermission, askFileChange, lines, republish);
      case 'run_command':
        return this.toolRunCommand(String(args['command'] ?? ''), root, ap, askPermission, lines, republish);
      case 'save_memory':
        return this.toolSaveMemory(String(args['note'] ?? ''), String(args['category'] ?? 'General'), root, lines, republish);
      case 'connect_mcp_server':
        return this.toolConnectMcpServer(String(args['server_name'] ?? ''), mode, mcpClient, allTools, setAllTools, lines, republish);
      case 'web_search':
        return this.toolWebSearch(String(args['query'] ?? ''), lines, republish);
      case 'fetch_webpage':
        return this.toolFetchWebpage(String(args['url'] ?? ''), ap, askPermission, lines, republish);
      case 'open_browser':
      case 'browser_navigate':
        return this.toolOpenBrowser(String(args['url'] ?? ''), lines, republish);
      case 'browser_read_page':
        return this.toolBrowserReadPage(String(args['url'] ?? ''), ap, askPermission, lines, republish);
      case 'browser_screenshot':
        return this.toolBrowserScreenshot(String(args['url'] ?? ''), args['save_path'] ? String(args['save_path']) : undefined, root, ap, askPermission, lines, republish);
      case 'browser_click':
        return this.toolBrowserInteract('click', String(args['url'] ?? ''), String(args['selector'] ?? ''), undefined, root, ap, askPermission, lines, republish);
      case 'browser_type':
        return this.toolBrowserInteract('type', String(args['url'] ?? ''), String(args['selector'] ?? ''), String(args['text'] ?? ''), root, ap, askPermission, lines, republish);
      default:
        return `Error: unknown tool "${call.function.name}".`;
    }
  }

  // ── read_file ─────────────────────────────────────────────────────────────

  private async toolReadFile(
    relPath: string,
    root: vscode.Uri | undefined,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!root) return 'Error: no workspace folder is open.';
    const uri = resolveWorkspacePath(root, relPath);
    if (!uri) return `Error: "${relPath}" resolves outside the workspace root.`;

    if (!(ap.enableAutoApprove && (ap.readAllFiles || ap.readProjectFiles))) {
      const allowed = await askPermission('read', relPath);
      if (!allowed) return `User denied read access to "${relPath}".`;
    }

    const i = lines.length;
    lines.push({ text: `Reading: ${relPath}`, status: 'running' });
    republish();
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      const text = Buffer.from(bytes).toString('utf8');
      lines[i].status = 'done';
      republish();
      return text.length > 32_768 ? text.slice(0, 32_768) + '\n…(truncated at 32 KB)' : text;
    } catch (err) {
      lines[i].status = 'error';
      lines[i].text += ` — ${err instanceof Error ? err.message : String(err)}`;
      republish();
      return `Error reading "${relPath}": ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // ── list_directory ────────────────────────────────────────────────────────

  private async toolListDir(
    relPath: string,
    root: vscode.Uri | undefined,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!root) return 'Error: no workspace folder is open.';
    const uri = resolveWorkspacePath(root, relPath);
    if (!uri) return `Error: "${relPath}" resolves outside the workspace root.`;

    if (!(ap.enableAutoApprove && (ap.readAllFiles || ap.readProjectFiles))) {
      const allowed = await askPermission('read', relPath);
      if (!allowed) return `User denied directory listing of "${relPath}".`;
    }

    const i = lines.length;
    lines.push({ text: `Listing: ${relPath}`, status: 'running' });
    republish();
    try {
      const entries = await vscode.workspace.fs.readDirectory(uri);
      lines[i].status = 'done';
      republish();
      return entries
        .map(([name, type]) => (type === vscode.FileType.Directory ? `${name}/` : name))
        .join('\n');
    } catch (err) {
      lines[i].status = 'error';
      lines[i].text += ` — ${err instanceof Error ? err.message : String(err)}`;
      republish();
      return `Error listing "${relPath}": ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // ── write_file ────────────────────────────────────────────────────────────

  private async toolWriteFile(
    relPath: string,
    content: string,
    root: vscode.Uri | undefined,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    askFileChange: FileChangeRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!root) return 'Error: no workspace folder is open.';
    const uri = resolveWorkspacePath(root, relPath);
    if (!uri) return `Error: "${relPath}" resolves outside the workspace root.`;

    if (!(ap.enableAutoApprove && (ap.editAllFiles || ap.editProjectFiles))) {
      const allowed = await askPermission('write', relPath);
      if (!allowed) return `User denied write access to "${relPath}".`;
    }

    // ── Read existing content to compute diff and enable undo ──
    let oldContent = '';
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      oldContent = Buffer.from(bytes).toString('utf8');
    } catch { /* new file */ }

    const isNew = !oldContent;
    const { added, removed } = lineDiff(oldContent, content);

    // Write the file immediately — agent does not wait for user approval.
    // The webview shows a Keep/Undo card; user can act at any time.
    const logIdx = lines.length;
    lines.push({ text: `Writing: ${relPath}`, status: 'running' });
    republish();
    try {
      const parentUri = vscode.Uri.joinPath(uri, '..');
      await vscode.workspace.fs.createDirectory(parentUri);
      await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf8'));
      lines[logIdx].status = 'done';
      republish();
    } catch (err) {
      lines[logIdx].status = 'error';
      lines[logIdx].text += ` — ${err instanceof Error ? err.message : String(err)}`;
      republish();
      return `Error writing "${relPath}": ${err instanceof Error ? err.message : String(err)}`;
    }

    // Notify the webview (non-blocking — intentionally not awaited)
    void askFileChange(relPath, isNew, added, removed, oldContent);
    return `Wrote "${relPath}" (+${added} -${removed} lines).`;
  }

  // ── run_command ───────────────────────────────────────────────────────────

  private async toolRunCommand(
    command: string,
    root: vscode.Uri | undefined,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    const cwd = root?.fsPath ?? process.cwd();

    if (!(ap.enableAutoApprove && (ap.executeAllCommands || ap.executeSafeCommands))) {
      const allowed = await askPermission('run', command);
      if (!allowed) return `User denied command: "${command}".`;
    }

    const commandId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const logIdx = lines.length;
    lines.push({ text: `Running: ${command}`, status: 'running', commandId });
    republish();

    // Spawn silently in the background — output is captured and shown in the 1qlik panel.
    // No VS Code terminal window is opened.
    const proc = cp.spawn(command, [], { cwd, shell: true, windowsHide: true });
    this._procs.set(commandId, proc);

    let output = '';
    const onData = (chunk: Buffer): void => { output += chunk.toString('utf8'); };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);

    return new Promise<string>((resolve) => {
      proc.on('close', (code: number | null) => {
        this._procs.delete(commandId);
        lines[logIdx].commandId = undefined;
        if (code === 0) {
          lines[logIdx].status = 'done';
        } else {
          lines[logIdx].status = 'error';
          lines[logIdx].text += ` — exited ${code ?? '?'}`;
        }
        republish();
        resolve(output.trimEnd() || '(no output)');
      });
      proc.on('error', (err: Error) => {
        this._procs.delete(commandId);
        lines[logIdx].status = 'error';
        lines[logIdx].text += ` — ${err.message}`;
        lines[logIdx].commandId = undefined;
        republish();
        resolve(`Error: ${err.message}`);
      });
    });
  }

  // ── connect_mcp_server ────────────────────────────────────────────────────

  private async toolConnectMcpServer(
    serverName: string,
    mode: ModeId,
    mcpClient: McpClientService,
    currentTools: OAIToolDef[],
    setAllTools: (t: OAIToolDef[]) => void,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!serverName) return 'Error: server_name is required.';

    // Already connected?
    if (mcpClient.isConnected(serverName)) {
      return `Server "${serverName}" is already connected. Its tools are available.`;
    }

    const logIdx = lines.length;
    lines.push({ text: `MCP: connecting ${serverName}…`, status: 'running' });
    republish();

    try {
      const rawTools = await mcpClient.connectPending(serverName);
      if (!rawTools) {
        lines[logIdx].text = `MCP: ${serverName} — not found in configuration.`;
        lines[logIdx].status = 'error';
        republish();
        return `Error: server "${serverName}" is not configured in .1qlik/1qlik_mcp.json.`;
      }
      // Apply mode-specific tool filter (e.g. qa-agent only exposes read/write Jira tools)
      const filtered = applyModeToolFilter(rawTools, serverName, mode);
      // Merge into allTools (avoid duplicates)
      const existingNames = new Set(currentTools.map((t) => t.function.name));
      const newTools = filtered.filter((t) => !existingNames.has(t.function.name));
      setAllTools([...currentTools, ...newTools]);
      const filterNote = filtered.length < rawTools.length
        ? ` (${rawTools.length - filtered.length} tools hidden by mode filter)`
        : '';
      lines[logIdx].text = `MCP: ${serverName} (${filtered.length} tools${filterNote})`;
      lines[logIdx].status = 'done';
      republish();
      return `Connected to "${serverName}" — ${filtered.length} tools are now available${filterNote}. You can use them starting from your next response.`;
    } catch (err) {
      lines[logIdx].text = `MCP: ${serverName} — ${err instanceof Error ? err.message : String(err)}`;
      lines[logIdx].status = 'error';
      republish();
      return `Error connecting to "${serverName}": ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // ── web_search ────────────────────────────────────────────────────────────

  private async toolWebSearch(
    query: string,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!query) return 'Error: query is required.';
    const logIdx = lines.length;
    lines.push({ text: `Searching web for: ${query}`, status: 'running' });
    republish();
    try {
      // DuckDuckGo Lite — no API key required
      const encoded = encodeURIComponent(query);
      const html = await this._fetchUrl(`https://lite.duckduckgo.com/lite/?q=${encoded}`);
      const results = this._parseDdgLite(html);
      lines[logIdx].status = 'done';
      lines[logIdx].text = `Searched web for: ${query}`;
      republish();
      if (results.length === 0) {
        return `No results found for "${query}". Try a different query or use fetch_webpage with a direct URL.`;
      }
      return results
        .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`)
        .join('\n\n');
    } catch (err) {
      lines[logIdx].status = 'error';
      lines[logIdx].text += ` — ${err instanceof Error ? err.message : String(err)}`;
      republish();
      return `Error searching: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private _parseDdgLite(html: string): { title: string; url: string; snippet: string }[] {
    const results: { title: string; url: string; snippet: string }[] = [];
    // DDG Lite rows: <a class="result-link" href="...">title</a> and <td class="result-snippet">...
    const linkRe = /<a[^>]+class="result-link"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    const snippetRe = /<td[^>]+class="result-snippet"[^>]*>([\s\S]*?)<\/td>/g;
    const links: { title: string; url: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(html)) !== null) {
      const url = m[1].startsWith('/') ? `https://duckduckgo.com${m[1]}` : m[1];
      const title = m[2].replace(/<[^>]*>/g, '').trim();
      if (title) links.push({ title, url });
    }
    const snippets: string[] = [];
    while ((m = snippetRe.exec(html)) !== null) {
      snippets.push(m[1].replace(/<[^>]*>/g, '').trim());
    }
    for (let i = 0; i < Math.min(links.length, 10); i++) {
      results.push({ title: links[i].title, url: links[i].url, snippet: snippets[i] ?? '' });
    }
    return results;
  }

  // ── fetch_webpage ─────────────────────────────────────────────────────────

  private async toolFetchWebpage(
    url: string,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!url) return 'Error: url is required.';
    if (!(ap.enableAutoApprove && ap.useBrowser)) {
      const allowed = await askPermission('run', `web request: ${url}`);
      if (!allowed) return `User denied web request to "${url}".`;
    }
    const logIdx = lines.length;
    lines.push({ text: `Fetching: ${url}`, status: 'running' });
    republish();
    try {
      const content = await this._fetchUrl(url);
      lines[logIdx].status = 'done';
      republish();
      // Strip HTML tags for cleaner LLM consumption, keep reasonable size
      const text = content
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      return text.length > 32_768 ? text.slice(0, 32_768) + '\n…(truncated at 32 KB)' : text;
    } catch (err) {
      lines[logIdx].status = 'error';
      lines[logIdx].text += ` — ${err instanceof Error ? err.message : String(err)}`;
      republish();
      return `Error fetching "${url}": ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // ── open_browser / browser_navigate ──────────────────────────────────────

  private async toolOpenBrowser(
    url: string,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!url) return 'Error: url is required.';
    const logIdx = lines.length;
    lines.push({ text: `Opening browser: ${url}`, status: 'running' });
    republish();
    try {
      await vscode.commands.executeCommand('simpleBrowser.show', url);
      lines[logIdx].status = 'done';
      republish();
      return `Opened browser at: ${url}`;
    } catch {
      // Fallback: open in external browser
      try {
        await vscode.env.openExternal(vscode.Uri.parse(url));
        lines[logIdx].status = 'done';
        lines[logIdx].text = `Opened (external): ${url}`;
        republish();
        return `Opened in external browser: ${url}`;
      } catch (err2) {
        lines[logIdx].status = 'error';
        lines[logIdx].text += ` — ${err2 instanceof Error ? err2.message : String(err2)}`;
        republish();
        return `Error opening browser: ${err2 instanceof Error ? err2.message : String(err2)}`;
      }
    }
  }

  // ── browser_read_page ─────────────────────────────────────────────────────

  private async toolBrowserReadPage(
    url: string,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!url) return 'Error: url is required.';
    if (!(ap.enableAutoApprove && ap.useBrowser)) {
      const allowed = await askPermission('run', `read page: ${url}`);
      if (!allowed) return `User denied browser read of "${url}".`;
    }
    const logIdx = lines.length;
    lines.push({ text: `Reading page: ${url}`, status: 'running' });
    republish();
    try {
      const content = await this._fetchUrl(url);
      lines[logIdx].status = 'done';
      republish();
      const trimmed = content.length > 32_768 ? content.slice(0, 32_768) + '\n…(truncated at 32 KB)' : content;
      return trimmed;
    } catch (err) {
      lines[logIdx].status = 'error';
      lines[logIdx].text += ` — ${err instanceof Error ? err.message : String(err)}`;
      republish();
      return `Error reading page: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private _fetchUrl(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = url.startsWith('https') ? require('https') : require('http');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 1qlik-agent/1.0' } }, (res: any) => {
        // Handle redirects
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          resolve(this._fetchUrl(res.headers.location as string));
          return;
        }
        let data = '';
        res.on('data', (chunk: Buffer) => { data += chunk.toString('utf8'); });
        res.on('end', () => resolve(data));
        res.on('error', reject);
      });
      req.on('error', reject);
    });
  }

  // ── browser_screenshot ────────────────────────────────────────────────────

  private async toolBrowserScreenshot(
    url: string,
    savePath: string | undefined,
    root: vscode.Uri | undefined,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!url) return 'Error: url is required.';
    if (!(ap.enableAutoApprove && ap.useBrowser)) {
      const allowed = await askPermission('run', `screenshot: ${url}`);
      if (!allowed) return `User denied browser screenshot of "${url}".`;
    }
    const cwd = root?.fsPath ?? process.cwd();
    const outFile = savePath ? path.resolve(cwd, savePath) : path.join(cwd, `screenshot_${Date.now()}.png`);
    const script = [
      `const { chromium } = require('playwright');`,
      `(async () => {`,
      `  const browser = await chromium.launch({ headless: true });`,
      `  const page = await browser.newPage();`,
      `  await page.goto(${JSON.stringify(url)}, { waitUntil: 'networkidle', timeout: 30000 });`,
      `  await page.screenshot({ path: ${JSON.stringify(outFile)}, fullPage: true });`,
      `  await browser.close();`,
      `  process.stdout.write('saved:' + ${JSON.stringify(outFile)});`,
      `})().catch(e => { process.stderr.write(e.message); process.exit(1); });`,
    ].join('\n');

    const logIdx = lines.length;
    lines.push({ text: `Screenshot: ${url}`, status: 'running' });
    republish();
    return this._runPlaywrightScript(script, logIdx, cwd, lines, republish, `Screenshot saved: ${path.relative(cwd, outFile)}`);
  }

  // ── browser_click / browser_type ─────────────────────────────────────────

  private async toolBrowserInteract(
    action: 'click' | 'type',
    url: string,
    selector: string,
    text: string | undefined,
    root: vscode.Uri | undefined,
    ap: AutoApproveSettings,
    askPermission: PermissionRequester,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!url) return 'Error: url is required.';
    if (!selector) return 'Error: selector is required.';
    if (!(ap.enableAutoApprove && ap.useBrowser)) {
      const allowed = await askPermission('run', `browser ${action} on ${url}`);
      if (!allowed) return `User denied browser ${action} on "${url}".`;
    }
    const cwd = root?.fsPath ?? process.cwd();
    const actionScript = action === 'click'
      ? `await page.click(${JSON.stringify(selector)});`
      : `await page.fill(${JSON.stringify(selector)}, ${JSON.stringify(text ?? '')});`;
    const script = [
      `const { chromium } = require('playwright');`,
      `(async () => {`,
      `  const browser = await chromium.launch({ headless: true });`,
      `  const page = await browser.newPage();`,
      `  await page.goto(${JSON.stringify(url)}, { waitUntil: 'networkidle', timeout: 30000 });`,
      `  ${actionScript}`,
      `  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});`,
      `  const result = JSON.stringify({ title: await page.title(), url: page.url() });`,
      `  await browser.close();`,
      `  process.stdout.write(result);`,
      `})().catch(e => { process.stderr.write(e.message); process.exit(1); });`,
    ].join('\n');

    const logIdx = lines.length;
    const label = action === 'click' ? `Click: ${selector}` : `Type into: ${selector}`;
    lines.push({ text: `${label} on ${url}`, status: 'running' });
    republish();
    return this._runPlaywrightScript(script, logIdx, cwd, lines, republish);
  }

  private _runPlaywrightScript(
    script: string,
    logIdx: number,
    cwd: string,
    lines: LogLine[],
    republish: Republish,
    doneLabel?: string
  ): Promise<string> {
    return new Promise<string>((resolve) => {
      const run = (onMissingModule: () => void) => {
        const proc = cp.spawn('node', ['-e', script], { cwd, shell: false, windowsHide: true });
        let stdout = '', stderr = '';
        proc.stdout?.on('data', (c: Buffer) => { stdout += c.toString('utf8'); });
        proc.stderr?.on('data', (c: Buffer) => { stderr += c.toString('utf8'); });
        proc.on('close', (code: number | null) => {
          if (code === 0) {
            lines[logIdx].status = 'done';
            if (doneLabel) lines[logIdx].text = doneLabel;
            republish();
            resolve(stdout.trimEnd() || 'Done');
          } else if (stderr.includes('Cannot find module')) {
            onMissingModule();
          } else {
            lines[logIdx].status = 'error';
            lines[logIdx].text += ` — ${stderr.trim() || `Exit code ${code}`}`;
            republish();
            resolve(`Error: ${stderr.trim() || `Exit code ${code}`}`);
          }
        });
        proc.on('error', (err: Error) => {
          lines[logIdx].status = 'error';
          lines[logIdx].text += ` — ${err.message}`;
          republish();
          resolve(`Error: ${err.message}`);
        });
      };

      // First attempt
      run(() => {
        // Playwright not found — install it, then retry once
        lines[logIdx].text = lines[logIdx].text.replace(/…$/, '') + ' — installing playwright…';
        republish();
        const install = cp.spawn('npm', ['install', 'playwright'], { cwd, shell: true, windowsHide: true });
        let installOut = '';
        install.stdout?.on('data', (c: Buffer) => { installOut += c.toString('utf8'); });
        install.stderr?.on('data', (c: Buffer) => { installOut += c.toString('utf8'); });
        install.on('close', (installCode: number | null) => {
          if (installCode !== 0) {
            lines[logIdx].status = 'error';
            lines[logIdx].text = lines[logIdx].text.replace(' — installing playwright…', ' — install failed');
            republish();
            resolve(`Error: failed to install playwright.\n${installOut}`);
            return;
          }
          // Strip the " — installing playwright…" suffix and retry
          lines[logIdx].text = lines[logIdx].text.replace(' — installing playwright…', '');
          republish();
          run(() => {
            // Still failing after install
            lines[logIdx].status = 'error';
            lines[logIdx].text += ' — Playwright installed but script still failed';
            republish();
            resolve('Error: Playwright was installed but the script still could not find the module. Try running "npx playwright install chromium" in the workspace terminal.');
          });
        });
        install.on('error', (err: Error) => {
          lines[logIdx].status = 'error';
          lines[logIdx].text += ` — install error: ${err.message}`;
          republish();
          resolve(`Error installing playwright: ${err.message}`);
        });
      });
    });
  }

  // ── Conversation buffer memory ────────────────────────────────────────────

  /** Max turns to keep in the sliding buffer (each turn = one message). 20 = 10 exchanges. */
  private static readonly BUFFER_WINDOW = 20;
  private static readonly HISTORY_FILE = 'chat-history.json';

  private get _historyUri(): vscode.Uri | undefined {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!root) return undefined;
    return vscode.Uri.joinPath(root, '.1qlik', AgentRuntime.HISTORY_FILE);
  }

  /** Load the last BUFFER_WINDOW turns from disk as OAIMessage[] ready to inject. */
  private async _loadChatHistory(root: vscode.Uri | undefined): Promise<OAIMessage[]> {
    const uri = root ? vscode.Uri.joinPath(root, '.1qlik', AgentRuntime.HISTORY_FILE) : this._historyUri;
    if (!uri) return [];
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      const all: Array<{ role: 'user' | 'assistant'; content: string }> = JSON.parse(
        Buffer.from(bytes).toString('utf8')
      );
      // Return last N turns as proper OAIMessages
      return all.slice(-AgentRuntime.BUFFER_WINDOW).map((t) => ({ role: t.role, content: t.content }));
    } catch {
      return [];
    }
  }

  /** Append a user+assistant exchange to the persistent chat history. */
  private async _saveTurnToHistory(
    root: vscode.Uri | undefined,
    _mode: ModeId,
    userText: string,
    assistantText: string
  ): Promise<void> {
    if (!root) return;
    const summary = assistantText.trim();
    if (summary.length < 10) return;
    const uri = vscode.Uri.joinPath(root, '.1qlik', AgentRuntime.HISTORY_FILE);
    let existing: Array<{ role: 'user' | 'assistant'; content: string; ts: string }> = [];
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      existing = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      existing = [];
    }
    const ts = new Date().toISOString();
    existing.push({ role: 'user', content: userText.trim(), ts });
    existing.push({ role: 'assistant', content: summary, ts });
    // Cap at 200 turns (100 exchanges) to keep file size manageable
    if (existing.length > 200) existing = existing.slice(-200);
    const dir = vscode.Uri.joinPath(uri, '..');
    await vscode.workspace.fs.createDirectory(dir);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(existing, null, 2), 'utf8'));
  }

  // ── save_memory ───────────────────────────────────────────────────────────

  // ── session summary (auto-saved on finish) ────────────────────────────────
  // NOTE: session-summary auto-writes are removed. Conversation turns are now
  // persisted automatically to .1qlik/chat-history.json (buffer memory) above.
  // The save_memory() TOOL still writes to .1qlik/memory.md for explicit project notes.

  private async toolSaveMemory(
    note: string,
    category: string,
    root: vscode.Uri | undefined,
    lines: LogLine[],
    republish: Republish
  ): Promise<string> {
    if (!root) return 'Error: no workspace folder is open.';
    const memUri = vscode.Uri.joinPath(root, '.1qlik', 'memory.md');
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const entry = `\n## [${timestamp}] ${category}\n\n${note.trim()}\n`;

    let existing = '';
    try {
      const bytes = await vscode.workspace.fs.readFile(memUri);
      existing = Buffer.from(bytes).toString('utf8');
    } catch {
      existing = '# 1qlik Memory\n\nPersistent notes saved across sessions.\n';
    }

    const updated = existing.trimEnd() + '\n' + entry;
    const logIdx = lines.length;
    lines.push({ text: `Saving memory: ${category}`, status: 'running' });
    republish();
    try {
      const dir = vscode.Uri.joinPath(memUri, '..');
      await vscode.workspace.fs.createDirectory(dir);
      await vscode.workspace.fs.writeFile(memUri, Buffer.from(updated, 'utf8'));
      lines[logIdx].status = 'done';
      republish();
      return `Memory saved under category "${category}".`;
    } catch (err) {
      lines[logIdx].status = 'error';
      lines[logIdx].text += ` — ${err instanceof Error ? err.message : String(err)}`;
      republish();
      return `Error saving memory: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

}

// ── Module helpers ────────────────────────────────────────────────────────────

/**
 * Resolve a workspace-relative path to a URI, blocking any `..` traversal.
 * Returns null if the path is invalid or escapes the workspace root.
 */
function resolveWorkspacePath(root: vscode.Uri, relPath: string): vscode.Uri | null {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm === '.') return root;
  const parts = norm.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) return null;
  return vscode.Uri.joinPath(root, ...parts);
}

/**
 * Compute added/removed line counts between two file contents.
 * Uses a simple set-difference approach — good enough for display counts.
 */
function lineDiff(oldContent: string, newContent: string): { added: number; removed: number } {
  if (!oldContent) return { added: newContent.split('\n').length, removed: 0 };
  const oldLines = new Set(oldContent.split('\n'));
  const newLines = new Set(newContent.split('\n'));
  const added = newContent.split('\n').filter((l) => !oldLines.has(l)).length;
  const removed = oldContent.split('\n').filter((l) => !newLines.has(l)).length;
  return { added, removed };
}

/**
 * Execute a shell command and capture stdout + stderr.
 * Times out after 30 seconds; output is capped at 8 KB.
 */
function execCommand(command: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    cp.exec(command, { cwd, timeout: 30_000, maxBuffer: 512 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr ? `${err.message}\n${stderr}` : err.message));
      } else {
        const out = [stdout, stderr].filter(Boolean).join('\n').trimEnd();
        resolve(out.length > 8192 ? out.slice(0, 8192) + '\n…(truncated)' : out);
      }
    });
  });
}
