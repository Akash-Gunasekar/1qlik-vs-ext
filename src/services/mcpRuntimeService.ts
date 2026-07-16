/**
 * mcpRuntimeService.ts
 *
 * Spawns MCP server processes (stdio JSON-RPC 2.0), performs the
 * MCP initialize handshake, discovers tools, and provides callTool().
 *
 * Lifecycle: create one McpClientService per agent run, call
 * connectServer() for each configured server, then disposeAll() when done.
 */

import * as cp from 'node:child_process';
import { McpServerConfig } from '../shared/messages';
import { OAIToolDef } from './providerClients';

// ── JSON-RPC 2.0 wire types ───────────────────────────────────────────────────

interface RpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: unknown;
}

interface RpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: unknown;
}

interface RpcResponse {
  jsonrpc: '2.0';
  id?: number;
  result?: unknown;
  error?: { code: number; message: string };
}

// ── MCP domain types ──────────────────────────────────────────────────────────

interface McpTool {
  name: string;
  description?: string;
  inputSchema?: {
    type: string;
    properties?: Record<string, unknown>;
    required?: string[];
    [k: string]: unknown;
  };
}

interface McpToolCallResult {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(
        `${label} timed out after ${ms / 1000}s (if this server runs via npx/uvx, a slow first-time ` +
        `package download can cause this — check credentials/network and try again once the package is cached)`
      )),
      ms
    );
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e: unknown) => { clearTimeout(t); reject(e); }
    );
  });
}

/** Produce a valid OAI function name (a-z A-Z 0-9 _ -), max 64 chars. */
function oaiFnName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

// ── Single stdio MCP connection ───────────────────────────────────────────────

class McpConnection {
  private readonly proc: cp.ChildProcess;
  private buffer = '';
  private stderrBuffer = '';
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private dead = false;

  constructor(config: McpServerConfig, cwd?: string) {
    // Merge process.env with any non-empty env overrides from config
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) env[k] = v;
    }
    for (const [k, v] of Object.entries(config.env ?? {})) {
      if (v) env[k] = v; // only override when caller supplied a non-empty value
    }

    // On Windows, commands like `npx` are .cmd scripts and require a shell to resolve.
    const useShell = process.platform === 'win32';
    // When shell:true, Node joins command+args into one string for cmd.exe and does NOT
    // auto-quote args containing spaces (unlike shell:false, which uses safe argv semantics).
    // Quote any arg with whitespace ourselves so paths like "...\Function Tools\foo.py" survive intact.
    const rawArgs = config.args ?? [];
    const args = useShell
      ? rawArgs.map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
      : rawArgs;
    this.proc = cp.spawn(config.command!, args, {
      env,
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: useShell,
      windowsHide: true,
    });

    this.proc.stdout?.on('data', (chunk: Buffer) => this.onData(chunk));
    // Capture stderr (capped) so process failures (e.g. "package not found") are diagnosable
    this.proc.stderr?.on('data', (chunk: Buffer) => {
      this.stderrBuffer += chunk.toString('utf8');
      if (this.stderrBuffer.length > 4096) this.stderrBuffer = this.stderrBuffer.slice(-4096);
    });
    this.proc.on('error', (err: Error) => this.failAll(this.enrichError(err.message)));
    this.proc.on('close', (code: number | null) => {
      if (!this.dead) this.failAll(this.enrichError(`MCP server process exited unexpectedly (code ${code ?? '?'})`));
    });
  }

  /** Append a trimmed stderr excerpt to an error message, when available, for actionable diagnostics. */
  private enrichError(baseMessage: string): Error {
    const detail = this.stderrBuffer.trim();
    if (!detail) return new Error(baseMessage);
    const excerpt = detail.split('\n').slice(-5).join('\n').trim();
    return new Error(`${baseMessage}: ${excerpt}`);
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8');
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let msg: RpcResponse;
      try { msg = JSON.parse(trimmed) as RpcResponse; } catch { continue; }
      if (msg.id === undefined) continue; // notification — skip
      const handler = this.pending.get(msg.id);
      if (!handler) continue;
      this.pending.delete(msg.id);
      if (msg.error) {
        handler.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
      } else {
        handler.resolve(msg.result);
      }
    }
  }

  private failAll(err: Error): void {
    this.dead = true;
    for (const h of this.pending.values()) h.reject(err);
    this.pending.clear();
  }

  request(method: string, params?: unknown): Promise<unknown> {
    if (this.dead) return Promise.reject(new Error('MCP connection is closed'));
    const id = this.nextId++;
    const promise = new Promise<unknown>((resolve, reject) =>
      this.pending.set(id, { resolve, reject })
    );
    const msg: RpcRequest = { jsonrpc: '2.0', id, method };
    if (params !== undefined) (msg as unknown as Record<string, unknown>)['params'] = params;
    this.proc.stdin?.write(JSON.stringify(msg) + '\n');
    return promise;
  }

  notify(method: string, params?: unknown): void {
    const msg: RpcNotification = { jsonrpc: '2.0', method };
    if (params !== undefined) (msg as unknown as Record<string, unknown>)['params'] = params;
    this.proc.stdin?.write(JSON.stringify(msg) + '\n');
  }

  destroy(): void {
    this.dead = true;
    try { this.proc.kill(); } catch { /* ignore */ }
  }
}

// ── McpClientService ──────────────────────────────────────────────────────────

interface ToolRef {
  serverKey: string;
  mcpName: string; // original MCP tool name
}

export class McpClientService {
  private readonly connections = new Map<string, McpConnection>();
  private readonly toolRefs = new Map<string, ToolRef>(); // oaiName → ref
  /** Configs for servers not yet connected — used for lazy on-demand connect. */
  private readonly pendingConfigs = new Map<string, { config: McpServerConfig; cwd?: string }>();

  /**
   * Connect to one MCP server, do the initialize handshake, and discover tools.
   * Returns OAIToolDef[] (prefixed with `mcp__<serverKey>__`) ready for the LLM.
   * Throws on failure so the caller can handle it gracefully.
   */
  async connectServer(
    serverKey: string,
    config: McpServerConfig,
    cwd?: string
  ): Promise<OAIToolDef[]> {
    if (config.type && config.type !== 'stdio') {
      throw new Error(`Server "${serverKey}" type "${config.type}" is not supported — only stdio is supported.`);
    }
    if (!config.command) {
      throw new Error(`Server "${serverKey}" has no command configured.`);
    }

    const conn = new McpConnection(config, cwd);

    // Initialize. Generous timeout: on a cold start, npx/uvx may need to download the
    // package and its dependencies before the server can respond at all.
    await withTimeout(
      conn.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: '1qlik', version: '0.1.0' },
      }),
      95_000,
      `MCP initialize [${serverKey}]`
    );
    conn.notify('notifications/initialized');

    // Discover tools
    const listResult = await withTimeout(
      conn.request('tools/list', {}),
      95_000,
      `MCP tools/list [${serverKey}]`
    ) as { tools?: McpTool[] };

    const mcpTools: McpTool[] = listResult.tools ?? [];
    this.connections.set(serverKey, conn);

    return mcpTools.map((t) => {
      const oaiName = oaiFnName(`mcp__${serverKey}__${t.name}`);
      this.toolRefs.set(oaiName, { serverKey, mcpName: t.name });
      return {
        type: 'function' as const,
        function: {
          name: oaiName,
          description: `[${serverKey}] ${t.description ?? t.name}`,
          parameters: (t.inputSchema ?? { type: 'object', properties: {} }) as object,
        },
      };
    });
  }

  /**
   * Register a server config for lazy connection (no handshake yet).
   * The server is connected on the first callTool() for any of its tools
   * — but since the tool list isn't known until connect, this is only useful
   * for servers the agent discovered via connectServer() in a previous run
   * or for explicit tool calls injected externally.
   */
  registerPending(serverKey: string, config: McpServerConfig, cwd?: string): void {
    if (!this.connections.has(serverKey)) {
      this.pendingConfigs.set(serverKey, { config, cwd });
    }
  }

  /** Returns true if the name is a registered MCP tool. */
  isMcpTool(oaiName: string): boolean {
    return this.toolRefs.has(oaiName);
  }

  /**
   * Call an MCP tool by its OAI-prefixed name.
   * If the backing server has a pending (lazy) config, connects it first.
   * Returns the text output or an error string.
   */
  async callTool(oaiName: string, args: Record<string, unknown>): Promise<string> {
    const ref = this.toolRefs.get(oaiName);
    if (!ref) return `Error: unknown MCP tool "${oaiName}".`;

    // Lazy connect if needed
    if (!this.connections.has(ref.serverKey)) {
      const pending = this.pendingConfigs.get(ref.serverKey);
      if (pending) {
        try {
          await this.connectServer(ref.serverKey, pending.config, pending.cwd);
          this.pendingConfigs.delete(ref.serverKey);
        } catch (err) {
          return `Error: MCP server "${ref.serverKey}" failed to connect — ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }

    const conn = this.connections.get(ref.serverKey);
    if (!conn) return `Error: MCP server "${ref.serverKey}" is not connected.`;

    const result = await withTimeout(
      conn.request('tools/call', { name: ref.mcpName, arguments: args }),
      60_000,
      `MCP tools/call [${ref.serverKey}] ${ref.mcpName}`
    ) as McpToolCallResult;

    const text = (result.content ?? [])
      .map((c) => c.text ?? '')
      .join('\n')
      .trim();

    if (result.isError) return `Error: ${text}`;
    return text || '(no output)';
  }

  /** Display label for a tool name: "jira → create_issue". */
  toolLabel(oaiName: string): string {
    const ref = this.toolRefs.get(oaiName);
    return ref ? `${ref.serverKey} → ${ref.mcpName}` : oaiName;
  }

  /** Returns true if the server is already connected. */
  isConnected(serverKey: string): boolean {
    return this.connections.has(serverKey);
  }

  /**
   * Connect a server that was previously registered with registerPending().
   * Returns its OAIToolDef[] on success, or null if not found in pending configs.
   * Throws on connection failure.
   */
  async connectPending(serverKey: string): Promise<OAIToolDef[] | null> {
    const pending = this.pendingConfigs.get(serverKey);
    if (!pending) return null;
    const tools = await this.connectServer(serverKey, pending.config, pending.cwd);
    this.pendingConfigs.delete(serverKey);
    return tools;
  }

  /** Kill all spawned server processes. */
  disposeAll(): void {
    for (const conn of this.connections.values()) conn.destroy();
    this.connections.clear();
    this.toolRefs.clear();
  }
}
