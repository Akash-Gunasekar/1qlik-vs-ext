import { useState } from 'preact/hooks';
import { getState, setState, useStore } from '../state/store';
import { postMessage } from '../vscodeApi';

// ── Built-in tool catalogue ───────────────────────────────────────────────────

const BUILTIN_TOOLS = [
  { name: 'thought',          description: 'Share reasoning and analysis before acting' },
  { name: 'update_plan',      description: 'Create and update the task checklist' },
  { name: 'read_file',        description: 'Read files in the workspace' },
  { name: 'list_directory',   description: 'List directory contents' },
  { name: 'write_file',       description: 'Write or create files' },
  { name: 'run_command',      description: 'Run shell commands' },
  { name: 'web_search',       description: 'Search the web via DuckDuckGo (no API key needed)' },
  { name: 'fetch_webpage',    description: 'Fetch a specific URL and return its content' },
  { name: 'open_browser',     description: 'Open a URL in the VS Code browser tab' },
  { name: 'browser_navigate', description: 'Navigate browser to a new URL' },
  { name: 'browser_read_page', description: 'Fetch page HTML content from a URL' },
  { name: 'browser_screenshot', description: 'Take a screenshot of a web page (requires Playwright)' },
  { name: 'browser_click',    description: 'Click an element on a page (requires Playwright)' },
  { name: 'browser_type',     description: 'Type text into a page input (requires Playwright)' },
];

type ServerToolsMap = ReturnType<typeof getState>['mcpServerTools'];
type ToolsCfg       = ReturnType<typeof getState>['toolsConfig'];

function countSelected(cfg: ToolsCfg, keys: string[], stMap: ServerToolsMap): number {
  let n = BUILTIN_TOOLS.filter((t) => !cfg.disabledBuiltins.includes(t.name)).length;
  for (const key of keys) {
    if (cfg.disabledMcpServers.includes(key)) continue;
    const st = stMap[key];
    if (!st || !st.tools.length) { n += 1; continue; }
    const dis = cfg.disabledMcpTools[key] ?? [];
    n += st.tools.filter((t) => !dis.includes(t.name)).length;
  }
  return n;
}

function countTotal(keys: string[], stMap: ServerToolsMap): number {
  let n = BUILTIN_TOOLS.length;
  for (const key of keys) n += stMap[key]?.tools.length || 1;
  return n;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg class={`ct-chevron${open ? ' ct-chevron-open' : ''}`}
      width="16" height="16" viewBox="0 0 16 16"
      fill="none" stroke="currentColor" stroke-width="1.6"
      stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

export function ToolsMenu() {
  const { toolsMenuOpen, toolsConfig, mcpServers, mcpServerTools } = useStore();
  const [search, setSearch]           = useState('');
  const [builtinOpen, setBuiltinOpen] = useState(false);
  const [serverOpen, setServerOpen]   = useState<Record<string, boolean>>({});

  if (!toolsMenuOpen) return null;

  const q     = search.toLowerCase();
  const close = () => setState({ toolsMenuOpen: false });

  // ── Built-in ──────────────────────────────────────────────────────────────
  const allBuiltinsOn  = BUILTIN_TOOLS.every((t) => !toolsConfig.disabledBuiltins.includes(t.name));
  const someBuiltinsOn = BUILTIN_TOOLS.some((t)  => !toolsConfig.disabledBuiltins.includes(t.name));
  const builtinOnCount = BUILTIN_TOOLS.filter((t) => !toolsConfig.disabledBuiltins.includes(t.name)).length;

  const toggleBuiltin = (name: string, e: Event) => {
    e.stopPropagation();
    const cfg = getState().toolsConfig;
    const dis = cfg.disabledBuiltins.includes(name)
      ? cfg.disabledBuiltins.filter((n) => n !== name)
      : [...cfg.disabledBuiltins, name];
    setState({ toolsConfig: { ...cfg, disabledBuiltins: dis } });
  };
  const toggleAllBuiltins = (e: Event) => {
    e.stopPropagation();
    const cfg = getState().toolsConfig;
    setState({ toolsConfig: { ...cfg, disabledBuiltins: allBuiltinsOn ? BUILTIN_TOOLS.map((t) => t.name) : [] } });
  };

  // ── MCP ───────────────────────────────────────────────────────────────────
  const toggleServer = (key: string, e: Event) => {
    e.stopPropagation();
    const cfg = getState().toolsConfig;
    const dis = cfg.disabledMcpServers.includes(key)
      ? cfg.disabledMcpServers.filter((k) => k !== key)
      : [...cfg.disabledMcpServers, key];
    setState({ toolsConfig: { ...cfg, disabledMcpServers: dis } });
  };
  const toggleServerTool = (serverKey: string, toolName: string, e: Event) => {
    e.stopPropagation();
    const cfg  = getState().toolsConfig;
    const prev = cfg.disabledMcpTools[serverKey] ?? [];
    const next = prev.includes(toolName) ? prev.filter((n) => n !== toolName) : [...prev, toolName];
    setState({ toolsConfig: { ...cfg, disabledMcpTools: { ...cfg.disabledMcpTools, [serverKey]: next } } });
  };
  const toggleAllServerTools = (serverKey: string, tools: { name: string }[], e: Event) => {
    e.stopPropagation();
    const cfg    = getState().toolsConfig;
    const prev   = cfg.disabledMcpTools[serverKey] ?? [];
    const allOn  = tools.every((t) => !prev.includes(t.name));
    setState({ toolsConfig: { ...cfg, disabledMcpTools: { ...cfg.disabledMcpTools, [serverKey]: allOn ? tools.map((t) => t.name) : [] } } });
  };
  const expandServer = (key: string) => {
    const nowOpen = !serverOpen[key];
    setServerOpen((p) => ({ ...p, [key]: nowOpen }));
    if (nowOpen && !mcpServerTools[key]) {
      const cur = getState().mcpServerTools;
      setState({ mcpServerTools: { ...cur, [key]: { loading: true, tools: [] } } });
      postMessage({ type: 'getMcpServerTools', requestId: key, serverKey: key });
    }
  };

  const visibleBuiltins = BUILTIN_TOOLS.filter(
    (t) => !q || t.name.includes(q) || t.description.toLowerCase().includes(q)
  );
  const selected = countSelected(toolsConfig, mcpServers, mcpServerTools);
  const total    = countTotal(mcpServers, mcpServerTools);

  return (
    <div class="ct-overlay" onClick={(e) => { if ((e.target as HTMLElement).classList.contains('ct-overlay')) close(); }}>
      <div class="ct-dialog" role="dialog" aria-label="Configure Tools">

        {/* ── Header ── */}
        <div class="ct-header">
          <input class="ct-search" type="text" placeholder="Filter tools…" value={search}
            onInput={(e) => setSearch((e.target as HTMLInputElement).value)} autoFocus />
          <span class="ct-count">{selected} / {total} selected</span>
          <button class="ct-ok" onClick={close}>OK</button>
        </div>

        {/* ── Body ── */}
        <div class="ct-body">

          {/* Built-In */}
          {(visibleBuiltins.length > 0 || !q) && (
            <div class="ct-group">
              <div class="ct-group-row" onClick={() => setBuiltinOpen((o) => !o)}>
                <Chevron open={builtinOpen} />
                <input type="checkbox" class="ct-check" checked={allBuiltinsOn}
                  ref={(el) => { if (el) el.indeterminate = !allBuiltinsOn && someBuiltinsOn; }}
                  onClick={toggleAllBuiltins} onChange={() => {}} />
                <span class="ct-group-label">Built-In</span>
                <span class="ct-group-count">{builtinOnCount} / {BUILTIN_TOOLS.length}</span>
              </div>
              {builtinOpen && visibleBuiltins.map((t) => (
                <label key={t.name} class="ct-item-row ct-item-builtin">
                  <input type="checkbox" class="ct-check" checked={!toolsConfig.disabledBuiltins.includes(t.name)}
                    onClick={(e) => toggleBuiltin(t.name, e)} onChange={() => {}} />
                  <span class="ct-item-icon">⚡</span>
                  <span class="ct-item-name">{t.name}</span>
                  <span class="ct-item-desc">{t.description}</span>
                </label>
              ))}
            </div>
          )}

          {/* MCP servers */}
          {mcpServers.map((key) => {
            const isOn     = !toolsConfig.disabledMcpServers.includes(key);
            const st       = mcpServerTools[key];
            const isOpen   = !!serverOpen[key];
            const tools    = st?.tools ?? [];
            const disabled = toolsConfig.disabledMcpTools[key] ?? [];
            const allToolsOn  = tools.length > 0 && tools.every((t) => !disabled.includes(t.name));
            const someToolsOn = tools.some((t) => !disabled.includes(t.name));
            const onCount  = tools.filter((t) => !disabled.includes(t.name)).length;
            const visibleTools = tools.filter(
              (t) => !q || t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)
            );
            if (q && !key.toLowerCase().includes(q) && visibleTools.length === 0) return null;

            return (
              <div key={key} class="ct-group">
                <div class="ct-group-row" onClick={() => expandServer(key)}>
                  <Chevron open={isOpen} />
                  <input type="checkbox" class="ct-check" checked={isOn}
                    onClick={(e) => toggleServer(key, e)} onChange={() => {}} />
                  <span class="ct-mcp-icon" aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                      <path d="m19.97,11.84c.66-.66,1.02-1.53,1.02-2.46s-.36-1.8-1.02-2.46l-.04-.04c-.66-.66-1.53-1.02-2.46-1.02c-.17,0-.34.03-.51.05c.02-.17.05-.33.05-.51c0-.93-.36-1.8-1.02-2.46c-.66-.66-1.53-1.02-2.46-1.02s-1.8.36-2.46,1.02l-7.87,7.87c-.27.27-.27.71,0,.98s.71.27.98,0l7.87-7.87c.39-.39.92-.61,1.47-.61s1.08.22,1.47.61c.39.39.61.92.61,1.48s-.22,1.08-.61,1.48l-5.86,5.86l-.08.08c-.27.27-.27.71,0,.98c.14.14.31.2.49.2s.36-.07.49-.2l5.94-5.94c.39-.39.92-.61,1.48-.61s1.08.22,1.47.61l.04.04c.39.39.61.92.61,1.47s-.22,1.08-.61,1.48l-7.11,7.11c-.63.63-.63,1.66,0,2.29l1.46,1.46c.14.14.31.2.49.2s.36-.07.49-.2c.27-.27.27-.71,0-.98l-1.46-1.46c-.09-.09-.09-.24,0-.33l7.11-7.11Z"/>
                    </svg>
                  </span>
                  <span class="ct-group-label ct-mcp-label">{key}</span>
                  {st && !st.loading
                    ? <span class="ct-group-count">{onCount} / {tools.length}</span>
                    : st?.loading && <span class="ct-loading-text">Loading…</span>}
                </div>

                {isOpen && (
                  <div class="ct-server-tools">
                    {st?.loading && (
                      <div class="ct-loading-row">
                        <span class="log-spinner" aria-hidden="true" />
                        Connecting to {key}…
                      </div>
                    )}
                    {st && !st.loading && tools.length === 0 && (
                      <div class="ct-loading-row ct-error-row">Could not load tools for {key}</div>
                    )}
                    {st && !st.loading && tools.length > 0 && (
                      <>
                        <label class="ct-item-row ct-item-all">
                          <input type="checkbox" class="ct-check" checked={allToolsOn}
                            ref={(el) => { if (el) el.indeterminate = !allToolsOn && someToolsOn; }}
                            onClick={(e) => toggleAllServerTools(key, tools, e)} onChange={() => {}} />
                          <span class="ct-item-name ct-all-label">All {key} tools</span>
                        </label>
                        {visibleTools.map((tool) => (
                          <label key={tool.name} class="ct-item-row">
                            <input type="checkbox" class="ct-check" checked={!disabled.includes(tool.name)}
                              onClick={(e) => toggleServerTool(key, tool.name, e)} onChange={() => {}} />
                            <span class="ct-item-icon ct-tool-icon" aria-hidden="true">
                              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M11 2a3 3 0 0 1 3 3 3 3 0 0 1-.45 1.57l-6.98 6.98A3 3 0 1 1 2.45 9.43L9.43 2.45A3 3 0 0 1 11 2z"/></svg>
                            </span>
                            <span class="ct-item-name">{tool.name}</span>
                            <span class="ct-item-desc">{tool.description}</span>
                          </label>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {q && visibleBuiltins.length === 0 && mcpServers.filter((k) => k.toLowerCase().includes(q)).length === 0 && (
            <div class="ct-empty">No tools match "{search}"</div>
          )}
        </div>
      </div>
    </div>
  );
}
