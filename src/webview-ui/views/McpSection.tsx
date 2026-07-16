import { useEffect, useState } from 'preact/hooks';
import { MCP_DEFAULT_CATALOG, McpDefaultServer } from '../../shared/messages';
import { newRequestId, onMessage, postMessage } from '../vscodeApi';

function ServerLogo({ server }: { server: McpDefaultServer }) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'broken'>('loading');

  if (server.iconUrl && status !== 'broken') {
    return (
      <div class="server-logo server-logo-wrap">
        {status === 'loading' && <div class="server-logo-skeleton" aria-hidden="true" />}
        <img
          class={`server-logo-img ${status === 'loaded' ? 'is-loaded' : ''}`}
          src={server.iconUrl}
          alt=""
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('broken')}
        />
      </div>
    );
  }

  return (
    <div class="server-logo" style={{ backgroundColor: server.logoColor }}>
      {server.logoLabel}
    </div>
  );
}

export function McpSection() {
  const [installedKeys, setInstalledKeys] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const refresh = () => {
    postMessage({ type: 'mcpGetInstalled', requestId: newRequestId() });
  };

  useEffect(() => {
    const unsub = onMessage((msg) => {
      if (msg.type === 'mcpInstalledKeys') {
        setInstalledKeys(new Set(msg.keys));
        setLoading(false);
      }
      if (msg.type === 'mcpInstallResult' || msg.type === 'mcpUninstallResult') {
        setBusyKey((k) => (k === msg.key ? null : k));
        if (msg.ok) {
          refresh();
        }
      }
    });
    refresh();
    return unsub;
  }, []);

  const toggle = (server: McpDefaultServer, installed: boolean) => {
    setBusyKey(server.key);
    if (installed) {
      postMessage({ type: 'mcpUninstall', requestId: newRequestId(), key: server.key });
    } else {
      postMessage({ type: 'mcpInstall', requestId: newRequestId(), key: server.key, config: server.config });
    }
  };

  return (
    <div class="mcp-section">
      <p class="hint">
        These MCP servers are configured in <code>.1qlik/1qlik_mcp.json</code> — separate from VS Code's own MCP
        config, so they're only available to 1qlik chat, not other tools.
      </p>

      {loading && <p class="hint">Loading…</p>}

      <div class="mcp-card-list">
        {!loading &&
          MCP_DEFAULT_CATALOG.map((server) => {
            const installed = installedKeys.has(server.key);
            const busy = busyKey === server.key;
            return (
              <div class="mcp-card" key={server.key}>
                <ServerLogo server={server} />
                <div class="mcp-card-body">
                  <div class="mcp-card-title-row">
                    <span class="mcp-card-name">{server.name}</span>
                  </div>
                  <p class="mcp-card-description">{server.description}</p>
                </div>
                <button
                  class={installed ? 'mcp-connected' : 'mcp-connect'}
                  disabled={busy}
                  onClick={() => toggle(server, installed)}
                >
                  {busy ? (installed ? 'Uninstalling...' : 'Installing...') : installed ? 'Uninstall' : 'Install'}
                </button>
              </div>
            );
          })}
      </div>

      <button class="mcp-wide-button" onClick={() => postMessage({ type: 'mcpOpenConfig', requestId: newRequestId() })}>
        Edit Configuration (add your own server)
      </button>
    </div>
  );
}
