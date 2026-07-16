import { JSX } from 'preact';
import { AutoApproveSettings } from '../../shared/messages';
import { setState, useStore } from '../state/store';
import { newRequestId, postMessage } from '../vscodeApi';
import {
  IconAgent,
  IconBell,
  IconCommandBox,
  IconEdit,
  IconFolder,
  IconFolderAll,
  IconMcp,
  IconPlay,
  IconSwap,
  IconWeb,
  IconX,
} from './icons';

type ActionKey = keyof Omit<AutoApproveSettings, 'enableNotifications' | 'maxRequests'>;

interface ActionDef {
  key: ActionKey;
  label: string;
  icon: (props: { size?: number }) => JSX.Element;
}

const ACTIONS_LEFT: ActionDef[] = [
  { key: 'enableAutoApprove', label: 'Enable auto-approve', icon: IconPlay },
  { key: 'readProjectFiles', label: 'Read project files', icon: IconFolder },
  { key: 'readAllFiles', label: 'Read all files', icon: IconFolderAll },
  { key: 'editProjectFiles', label: 'Edit project files', icon: IconEdit },
  { key: 'editAllFiles', label: 'Edit all files', icon: IconAgent },
];

const ACTIONS_RIGHT: ActionDef[] = [
  { key: 'executeSafeCommands', label: 'Execute safe commands', icon: IconCommandBox },
  { key: 'executeAllCommands', label: 'Execute all commands', icon: IconCommandBox },
  { key: 'useBrowser', label: 'Use the browser', icon: IconWeb },
  { key: 'useMcpServers', label: 'Use MCP servers', icon: IconMcp },
];

const ALL_ACTION_KEYS: ActionKey[] = [...ACTIONS_LEFT, ...ACTIONS_RIGHT].map((a) => a.key);

export function AutoApproveMenu() {
  const { autoApproveMenuOpen, autoApprove } = useStore();

  if (!autoApproveMenuOpen) {
    return null;
  }

  const close = () => setState({ autoApproveMenuOpen: false });

  const persist = (next: AutoApproveSettings) => {
    setState({ autoApprove: next });
    postMessage({ type: 'setAutoApprove', requestId: newRequestId(), settings: next, target: 'workspace' });
  };

  const toggleAction = (key: ActionKey) => {
    persist({ ...autoApprove, [key]: !autoApprove[key] });
  };

  const allChecked = ALL_ACTION_KEYS.every((k) => autoApprove[k]);

  const toggleAll = () => {
    const next = { ...autoApprove };
    for (const key of ALL_ACTION_KEYS) {
      next[key] = !allChecked;
    }
    persist(next);
  };

  const setMaxRequests = (value: string) => {
    const n = parseInt(value, 10);
    if (!Number.isNaN(n) && n > 0) {
      persist({ ...autoApprove, maxRequests: n });
    }
  };

  return (
    <div class="popup-overlay" onClick={close}>
      <div class="auto-approve-menu" onClick={(e) => e.stopPropagation()}>
        <div class="auto-approve-header">
          <h3>Auto-approve Settings</h3>
          <button onClick={close}>
            <IconX size={16} />
          </button>
        </div>

        <div class="auto-approve-section-label-row">
          <span class="auto-approve-section-label">Actions:</span>
          <label class="checkbox-row toggle-all">
            <input type="checkbox" checked={allChecked} onChange={toggleAll} />
            <span>Toggle all</span>
          </label>
        </div>

        <div class="auto-approve-grid">
          <div class="auto-approve-column">
            {ACTIONS_LEFT.map((a) => (
              <label class="checkbox-row" key={a.key}>
                <input type="checkbox" checked={autoApprove[a.key]} onChange={() => toggleAction(a.key)} />
                <a.icon size={16} />
                <span>{a.label}</span>
              </label>
            ))}
          </div>
          <div class="auto-approve-column">
            {ACTIONS_RIGHT.map((a) => (
              <label class="checkbox-row" key={a.key}>
                <input type="checkbox" checked={autoApprove[a.key]} onChange={() => toggleAction(a.key)} />
                <a.icon size={16} />
                <span>{a.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div class="auto-approve-section-label">Quick Settings:</div>

        <label class="checkbox-row">
          <input
            type="checkbox"
            checked={autoApprove.enableNotifications}
            onChange={() => persist({ ...autoApprove, enableNotifications: !autoApprove.enableNotifications })}
          />
          <IconBell size={16} />
          <span>Enable notifications</span>
        </label>

        <label class="max-requests-row">
          <IconSwap size={16} />
          <span>Max Requests:</span>
          <input
            type="number"
            min={1}
            value={autoApprove.maxRequests}
            onInput={(e) => setMaxRequests((e.target as HTMLInputElement).value)}
          />
        </label>
      </div>
    </div>
  );
}
