import { useState, useEffect } from 'preact/hooks';
import { JSX } from 'preact';
import { ModelCatalogEntry, UsageEntry } from '../../shared/messages';
import { SettingsSection, setState, useStore } from '../state/store';
import { newRequestId, postMessage } from '../vscodeApi';
import {
  IconAbout,
  IconAgents,
  IconBrowser,
  IconDebug,
  IconFeatures,
  IconGear,
  IconMcp,
  IconModel,
  IconPrerequisites,
  IconTerminal,
  IconUsage,
} from '../components/icons';
import { McpSection } from './McpSection';

const NAV: { id: SettingsSection; label: string; icon: (props: { size?: number }) => JSX.Element }[] = [
  { id: 'model', label: 'Model', icon: IconModel },
  { id: 'usage', label: 'Usage', icon: IconUsage },
  { id: 'agents', label: 'Agents', icon: IconAgents },
  { id: 'general', label: 'General', icon: IconGear },
  { id: 'features', label: 'Features', icon: IconFeatures },
  { id: 'browser', label: 'Browser', icon: IconBrowser },
  { id: 'terminal', label: 'Terminal', icon: IconTerminal },
  { id: 'mcp', label: 'MCP', icon: IconMcp },
  { id: 'prerequisites', label: 'Prerequisites', icon: IconPrerequisites },
  { id: 'debug', label: 'Debug', icon: IconDebug },
  { id: 'about', label: 'About', icon: IconAbout },
];

export function SettingsPage() {
  const { settingsSection } = useStore();
  const activeNav = NAV.find((n) => n.id === settingsSection) ?? NAV[0];

  return (
    <div class="settings-page">
      <div class="settings-page-header">
        <span>Settings</span>
        <button class="done-button" onClick={() => setState({ settingsOpen: false })}>
          Done
        </button>
      </div>
      <div class="settings-page-body">
        <div class="settings-nav">
          {NAV.map((item) => (
            <button
              key={item.id}
              class={`settings-nav-item ${settingsSection === item.id ? 'active' : ''}`}
              onClick={() => setState({ settingsSection: item.id })}
            >
              <item.icon size={16} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        <div class="settings-content">
          <div class="settings-content-title">
            <activeNav.icon size={18} />
            <h2>{activeNav.label}</h2>
          </div>
          {settingsSection === 'model' && <ModelSection />}
          {settingsSection === 'usage' && <UsageSection />}
          {settingsSection === 'mcp' && <McpSection />}
          {settingsSection !== 'model' && settingsSection !== 'usage' && settingsSection !== 'mcp' && <ComingSoon />}
        </div>
      </div>
    </div>
  );
}

function ComingSoon() {
  return <p class="hint">Coming soon.</p>;
}

function formatPrice(price: string | null): string | null {
  if (!price) {
    return null;
  }
  const perMillion = parseFloat(price) * 1_000_000;
  if (Number.isNaN(perMillion)) {
    return null;
  }
  return perMillion === 0 ? 'free' : `$${perMillion.toFixed(2)}/M`;
}

const VISIBLE_LIMIT = 50;

function ModelSection() {
  const { provider, model, providerEndpoint, hasApiKey, apiKeySaveStatus, modelCatalog } = useStore();
  const [providerFilter, setProviderFilter] = useState(provider);
  const [search, setSearch] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [endpoint, setEndpoint] = useState(providerEndpoint);
  const [target, setTarget] = useState<'workspace' | 'global'>('workspace');
  const [isModelDropdownOpen, setModelDropdownOpen] = useState(false);

  // Sync endpoint input when settings refresh from backend
  useEffect(() => { setEndpoint(providerEndpoint); }, [providerEndpoint]);
  // Keep provider filter aligned with backend-selected provider
  useEffect(() => { setProviderFilter(provider); }, [provider]);

  const ENDPOINT_PROVIDERS = new Set(['azure', 'vertexai', 'bedrock']);
  const needsEndpoint = ENDPOINT_PROVIDERS.has(providerFilter);

  const providers = Array.from(new Set(modelCatalog.map((m) => m.provider))).sort();

  let filtered = providerFilter ? modelCatalog.filter((m) => m.provider === providerFilter) : modelCatalog;
  if (search.trim()) {
    const q = search.trim().toLowerCase();
    filtered = filtered.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  }
  const visible = filtered.slice(0, VISIBLE_LIMIT);
  const selectedModel = modelCatalog.find((m) => m.id === model && (!providerFilter || m.provider === providerFilter));
  const selectedLabel = modelCatalog.length === 0 ? 'Loading models...' : selectedModel?.id || 'Choose a model';

  const selectModel = (entry: ModelCatalogEntry) => {
    setState({ provider: entry.provider, model: entry.id });
    setModelDropdownOpen(false);
    postMessage({
      type: 'providerChanged',
      requestId: newRequestId(),
      provider: entry.provider,
      model: entry.id,
      target,
    });
  };

  const saveApiKey = () => {
    if (!apiKey.trim()) {
      return;
    }
    setState({ apiKeySaveStatus: 'saving' });
    postMessage({ type: 'saveApiKey', requestId: newRequestId(), provider, apiKey: apiKey.trim() });
    setApiKey('');
  };

  const saveEndpoint = () => {
    postMessage({ type: 'saveEndpoint', requestId: newRequestId(), provider: providerFilter || provider, endpoint: endpoint.trim(), target });
  };

  const ENDPOINT_LABEL: Record<string, string> = {
    azure: 'Azure Endpoint URL (e.g. https://myresource.openai.azure.com)',
    vertexai: 'Vertex AI Endpoint URL (e.g. https://us-central1-aiplatform.googleapis.com/v1/projects/…/endpoints/openapi)',
    bedrock: 'AWS Region (e.g. us-east-1)',
  };
  const ENDPOINT_PLACEHOLDER: Record<string, string> = {
    azure: 'https://myresource.openai.azure.com',
    vertexai: 'https://us-central1-aiplatform.googleapis.com/v1/projects/MY-PROJECT/locations/us-central1/endpoints/openapi',
    bedrock: 'us-east-1',
  };
  const APIKEY_HINT: Record<string, string> = {
    azure: 'Azure OpenAI API key (from Azure portal)',
    vertexai: 'GCP OAuth2 access token (run: gcloud auth print-access-token)',
    bedrock: 'AWS credentials in format: accessKeyId::secretAccessKey (optionally ::sessionToken)',
  };

  return (
    <>
      <label class="field">
        <span>Save selection to</span>
        <select value={target} onChange={(e) => setTarget((e.target as HTMLSelectElement).value as 'workspace' | 'global')}>
          <option value="workspace">This workspace</option>
          <option value="global">Global (all workspaces)</option>
        </select>
      </label>

      <label class="field">
        <span>Provider ({providers.length} available)</span>
        <select
          value={providerFilter}
          onChange={(e) => {
            const nextProvider = (e.target as HTMLSelectElement).value;
            setProviderFilter(nextProvider);
            setModelDropdownOpen(false);
            setSearch('');
            // Changing provider invalidates any previously selected model.
            setState({ provider: nextProvider, model: '' });
            postMessage({
              type: 'providerChanged',
              requestId: newRequestId(),
              provider: nextProvider,
              model: '',
              target,
            });
          }}
        >
          <option value="">All Providers</option>
          {providers.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>

      <div class="field model-dropdown-field">
        <span>Models ({filtered.length} of {modelCatalog.length})</span>
        <button
          class="model-dropdown-trigger"
          type="button"
          aria-expanded={isModelDropdownOpen}
          aria-haspopup="listbox"
          disabled={modelCatalog.length === 0}
          onClick={() => setModelDropdownOpen((open) => !open)}
        >
          <span>{selectedLabel}</span>
          <span class="model-dropdown-chevron">▾</span>
        </button>

        {isModelDropdownOpen && (
          <div class="model-dropdown-panel">
            <input
              class="model-dropdown-search"
              type="text"
              value={search}
              placeholder="Search models"
              onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
            />
            <div class="model-list" role="listbox">
            {modelCatalog.length === 0 && <p class="hint">Loading model catalog…</p>}
            {modelCatalog.length > 0 && filtered.length === 0 && <p class="hint">No models match your filters.</p>}
            {visible.map((entry) => {
              const priceLabel = formatPrice(entry.promptPrice);
              return (
                <button
                  key={entry.id}
                  class={`model-row ${entry.id === model ? 'selected' : ''}`}
                  type="button"
                  role="option"
                  aria-selected={entry.id === model}
                  onClick={() => selectModel(entry)}
                >
                  <div class="model-row-main">
                    <span class="model-row-id">{entry.id}</span>
                    {entry.supportsTools && <span class="model-badge">TOOLS</span>}
                  </div>
                  <div class="model-row-meta">
                    {entry.contextLength ? `${Math.round(entry.contextLength / 1000)}K ctx` : null}
                    {entry.contextLength && priceLabel ? ' · ' : null}
                    {priceLabel ? `${priceLabel} in` : null}
                  </div>
                </button>
              );
            })}
            {filtered.length > visible.length && (
              <p class="hint">
                Showing {visible.length} of {filtered.length} — refine your search to see more.
              </p>
            )}
            </div>
          </div>
        )}
      </div>

      <div class="field">
        <span>API Key {hasApiKey ? <span class="badge-ok">configured ✓</span> : <span class="badge-missing">not set</span>}</span>
        <div class="input-row">
          <input
            type="password"
            value={apiKey}
            placeholder={APIKEY_HINT[providerFilter] ?? `Enter API key for ${provider}`}
            onInput={(e) => setApiKey((e.target as HTMLInputElement).value)}
          />
          <button onClick={saveApiKey} disabled={apiKeySaveStatus === 'saving'}>
            Save
          </button>
        </div>
        {apiKeySaveStatus === 'saved' && <p class="hint">Saved.</p>}
        {apiKeySaveStatus === 'error' && <p class="hint hint-error">Failed to save key.</p>}
      </div>

      {needsEndpoint && (
        <div class="field">
          <span>{ENDPOINT_LABEL[providerFilter] ?? 'Endpoint'}</span>
          <div class="input-row">
            <input
              type="text"
              value={endpoint}
              placeholder={ENDPOINT_PLACEHOLDER[providerFilter] ?? ''}
              onInput={(e) => setEndpoint((e.target as HTMLInputElement).value)}
            />
            <button type="button" onClick={saveEndpoint}>Save</button>
          </div>
          {endpoint && <p class="hint">Saved to {target} settings.</p>}
        </div>
      )}
    </>
  );
}

// ── Usage Section ─────────────────────────────────────────────────────────────

const PROVIDER_COLORS: Record<string, string> = {
  openrouter: '#8B5CF6',
  anthropic:  '#D97706',
  openai:     '#10B981',
  google:     '#4285F4',
  groq:       '#F43F5E',
  ollama:     '#06B6D4',
  azure:      '#0078D4',
  vertexai:   '#34A853',
  bedrock:    '#FF9900',
};

const DAY_COLORS = ['#10B981','#4F46E5','#8B5CF6','#F59E0B','#06B6D4','#F43F5E','#EC4899'];

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function UsageSection() {
  const { usageData } = useStore();

  useEffect(() => {
    postMessage({ type: 'getUsage', requestId: newRequestId() });
  }, []);

  // Build last-7-days data
  const days: { label: string; date: string; input: number; output: number; requests: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const date = d.toISOString().slice(0, 10);
    const dayEntries = usageData.filter((e) => e.date === date);
    const label = i === 0 ? 'Today' : d.toLocaleDateString('en', { weekday: 'short' });
    days.push({
      label,
      date,
      input: dayEntries.reduce((s, e) => s + e.inputTokens, 0),
      output: dayEntries.reduce((s, e) => s + e.outputTokens, 0),
      requests: dayEntries.reduce((s, e) => s + e.requests, 0),
    });
  }

  const maxTokens = Math.max(...days.map((d) => d.input + d.output), 1);

  // Totals
  const totalRequests = usageData.reduce((s, e) => s + e.requests, 0);
  const totalInput    = usageData.reduce((s, e) => s + e.inputTokens, 0);
  const totalOutput   = usageData.reduce((s, e) => s + e.outputTokens, 0);

  // By-model breakdown (last 30 days)
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const recent = usageData.filter((e) => e.date >= cutoff);
  const byModel: Record<string, { provider: string; tokens: number; requests: number }> = {};
  for (const e of recent) {
    const key = e.model;
    if (!byModel[key]) byModel[key] = { provider: e.provider, tokens: 0, requests: 0 };
    byModel[key].tokens  += e.inputTokens + e.outputTokens;
    byModel[key].requests += e.requests;
  }
  const modelRows = Object.entries(byModel)
    .sort((a, b) => b[1].tokens - a[1].tokens)
    .slice(0, 8);
  const maxModelTokens = Math.max(...modelRows.map((r) => r[1].tokens), 1);

  const isEmpty = usageData.length === 0;

  return (
    <div class="usage-section">
      {isEmpty ? (
        <div class="usage-empty">
          <div class="usage-empty-icon">📊</div>
          <p>No usage recorded yet.</p>
          <p class="hint">Token usage will appear here after your first chat session.</p>
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div class="usage-cards">
            <div class="usage-card usage-card-requests">
              <div class="usage-card-value">{fmtNum(totalRequests)}</div>
              <div class="usage-card-label">Requests</div>
            </div>
            <div class="usage-card usage-card-input">
              <div class="usage-card-value">{fmtNum(totalInput)}</div>
              <div class="usage-card-label">Input Tokens</div>
            </div>
            <div class="usage-card usage-card-output">
              <div class="usage-card-value">{fmtNum(totalOutput)}</div>
              <div class="usage-card-label">Output Tokens</div>
            </div>
            <div class="usage-card usage-card-total">
              <div class="usage-card-value">{fmtNum(totalInput + totalOutput)}</div>
              <div class="usage-card-label">Total Tokens</div>
            </div>
          </div>

          {/* 7-day bar chart */}
          <div class="usage-chart-section">
            <div class="usage-chart-title">Last 7 Days</div>
            <div class="usage-bar-chart">
              {days.map((day, idx) => {
                const total = day.input + day.output;
                const heightPct = total > 0 ? Math.max((total / maxTokens) * 100, 4) : 2;
                const color = DAY_COLORS[idx % DAY_COLORS.length];
                return (
                  <div class="usage-bar-col" key={day.date} title={`${day.label}: ${fmtNum(total)} tokens, ${day.requests} requests`}>
                    <div class="usage-bar-value">{total > 0 ? fmtNum(total) : ''}</div>
                    <div class="usage-bar-track">
                      <div
                        class="usage-bar-fill"
                        style={`height:${heightPct}%;background:${color};box-shadow:0 0 8px ${color}66;`}
                      />
                    </div>
                    <div class="usage-bar-label" style={`color:${color};`}>{day.label}</div>
                    {day.requests > 0 && <div class="usage-bar-req">{day.requests}r</div>}
                  </div>
                );
              })}
            </div>
          </div>

          {/* By-model breakdown */}
          {modelRows.length > 0 && (
            <div class="usage-model-section">
              <div class="usage-chart-title">By Model (last 30 days)</div>
              <div class="usage-model-list">
                {modelRows.map(([modelId, info]) => {
                  const barPct = (info.tokens / maxModelTokens) * 100;
                  const color = PROVIDER_COLORS[info.provider] ?? '#6B7280';
                  const shortName = modelId.split('/').pop()?.replace(/:free$/, '') ?? modelId;
                  return (
                    <div class="usage-model-row" key={modelId}>
                      <div class="usage-model-name" title={modelId}>{shortName}</div>
                      <div class="usage-model-bar-wrap">
                        <div
                          class="usage-model-bar"
                          style={`width:${barPct}%;background:linear-gradient(90deg,${color},${color}99);box-shadow:0 0 6px ${color}44;`}
                        />
                      </div>
                      <div class="usage-model-stat">{fmtNum(info.tokens)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

