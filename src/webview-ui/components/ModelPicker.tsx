import { useState } from 'preact/hooks';
import { ModelCatalogEntry } from '../../shared/messages';
import { setState, useStore } from '../state/store';
import { newRequestId, postMessage } from '../vscodeApi';

function formatCtx(len: number | null): string {
  if (!len) return '';
  return len >= 1000000 ? `${Math.round(len / 1000000)}M` : `${Math.round(len / 1000)}K`;
}

export function ModelPicker() {
  const { modelPickerOpen, model, provider, modelCatalog } = useStore();
  const [search, setSearch] = useState('');
  const [othersExpanded, setOthersExpanded] = useState(false);

  if (!modelPickerOpen) return null;

  const q = search.toLowerCase().trim();
  const filtered = q
    ? modelCatalog.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
    : modelCatalog;

  const currentModels = filtered.filter((m) => m.provider === provider);
  const otherModels   = filtered.filter((m) => m.provider !== provider);
  const otherProviders = [...new Set(otherModels.map((m) => m.provider))].sort();

  const selectModel = (entry: ModelCatalogEntry) => {
    setState({ model: entry.id, provider: entry.provider as any, modelPickerOpen: false });
    postMessage({ type: 'providerChanged', requestId: newRequestId(), provider: entry.provider as any, model: entry.id, target: 'workspace' });
    setSearch('');
  };

  const openSettings = () => {
    setState({ settingsOpen: true, settingsSection: 'model', modelPickerOpen: false });
    setSearch('');
  };

  return (
    <div class="popup-overlay" onClick={() => setState({ modelPickerOpen: false })}>
      <div class="model-picker" onClick={(e) => e.stopPropagation()}>

        {/* Search */}
        <div class="model-picker-search">
          <input
            type="text"
            placeholder="Search models…"
            value={search}
            autoFocus
            onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
          />
        </div>

        <div class="model-picker-list">
          {/* Current provider */}
          {currentModels.length > 0 && (
            <div class="menu-group">
              <div class="menu-group-label">{provider}</div>
              {currentModels.map((entry) => {
                const active = entry.id === model;
                const ctx = formatCtx(entry.contextLength);
                return (
                  <button
                    key={entry.id}
                    class={`model-picker-row ${active ? 'active' : ''}`}
                    onClick={() => selectModel(entry)}
                  >
                    <span class="model-picker-check">{active ? '✓' : ''}</span>
                    <span class="model-picker-name">{entry.name.replace(/^[^:]+:\s*/, '')}</span>
                    {ctx && <span class="model-picker-ctx">{ctx}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {/* Other providers — collapsed by default unless searching */}
          {otherProviders.length > 0 && (
            <div class="menu-group">
              {q ? (
                /* searching — show all matches flat */
                <>
                  <div class="menu-group-label">Other providers</div>
                  {otherModels.slice(0, 40).map((entry) => (
                    <button key={entry.id} class="model-picker-row" onClick={() => selectModel(entry)}>
                      <span class="model-picker-check" />
                      <span class="model-picker-name">{entry.name.replace(/^[^:]+:\s*/, '')}</span>
                      <span class="model-picker-provider">{entry.provider}</span>
                    </button>
                  ))}
                </>
              ) : (
                /* not searching — collapsible grouped list */
                <>
                  <button
                    class="model-picker-section-toggle"
                    onClick={() => setOthersExpanded((v) => !v)}
                  >
                    <span class="model-picker-toggle-icon">{othersExpanded ? '▾' : '›'}</span>
                    <span>Other Models</span>
                    <span class="model-picker-count">{otherModels.length}</span>
                  </button>
                  {othersExpanded && otherProviders.map((prov) => (
                    <div key={prov} class="model-picker-subgroup">
                      <div class="model-picker-subgroup-label">{prov}</div>
                      {otherModels.filter((m) => m.provider === prov).slice(0, 5).map((entry) => (
                        <button key={entry.id} class="model-picker-row" onClick={() => selectModel(entry)}>
                          <span class="model-picker-check" />
                          <span class="model-picker-name">{entry.name.replace(/^[^:]+:\s*/, '')}</span>
                          <span class="model-picker-ctx">{formatCtx(entry.contextLength)}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}

          {filtered.length === 0 && (
            <p class="model-picker-empty">No models match "{search}"</p>
          )}
        </div>

        {/* Footer */}
        <div class="model-picker-footer">
          <button onClick={openSettings}>⚙ Configure providers &amp; models</button>
        </div>

      </div>
    </div>
  );
}
