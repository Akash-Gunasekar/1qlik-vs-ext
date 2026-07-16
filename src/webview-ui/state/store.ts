import { useEffect, useState } from 'preact/hooks';
import { AutoApproveSettings, ChatContent, DEFAULT_AUTO_APPROVE, FileChangeProposal, ModeId, ModelCatalogEntry, Provider, ToolsConfig, UsageEntry } from '../../shared/messages';

export interface PendingPermission {
  permId: string;
  action: 'read' | 'write' | 'run';
  detail: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  mode?: ModeId;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  content: ChatContent;
}

export type SettingsSection =
  | 'model'
  | 'agents'
  | 'general'
  | 'features'
  | 'browser'
  | 'terminal'
  | 'mcp'
  | 'usage'
  | 'prerequisites'
  | 'debug'
  | 'about';

export interface AppState {
  mode: ModeId;
  modeMenuOpen: boolean;
  mentionMenuOpen: boolean;
  autoApproveMenuOpen: boolean;
  modelPickerOpen: boolean;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  messages: ChatMessage[];
  pending: boolean;
  pendingPermissions: PendingPermission[];
  pendingFileChanges: FileChangeProposal[];
  activeFile: { name: string; path: string } | null;
  contextFiles: { name: string; path: string }[];
  todosVisible: boolean;
  toolsMenuOpen: boolean;
  mcpServers: string[];
  mcpServerTools: Record<string, { loading: boolean; tools: Array<{ name: string; description: string }> }>;
  toolsConfig: ToolsConfig;
  provider: Provider;
  model: string;
  providerEndpoint: string;
  hasApiKey: boolean;
  apiKeySaveStatus: 'idle' | 'saving' | 'saved' | 'error';
  autoApprove: AutoApproveSettings;
  modelCatalog: ModelCatalogEntry[];
  suggestedInput: string;
  usageData: UsageEntry[];
}

const state: AppState = {
  mode: 'explore',
  modeMenuOpen: false,
  mentionMenuOpen: false,
  autoApproveMenuOpen: false,
  modelPickerOpen: false,
  settingsOpen: false,
  settingsSection: 'model',
  messages: [],
  pending: false,
  pendingPermissions: [],
  pendingFileChanges: [],
  activeFile: null,
  contextFiles: [],
  todosVisible: true,
  toolsMenuOpen: false,
  mcpServers: [],
  mcpServerTools: {},
  toolsConfig: { disabledBuiltins: [], disabledMcpServers: [], disabledMcpTools: {} },
  provider: 'anthropic',
  model: '',
  providerEndpoint: '',
  hasApiKey: false,
  apiKeySaveStatus: 'idle',
  autoApprove: DEFAULT_AUTO_APPROVE,
  modelCatalog: [],
  suggestedInput: '',
  usageData: [],
};

type Subscriber = () => void;
const subscribers = new Set<Subscriber>();

export function getState(): AppState {
  return state;
}

export function setState(patch: Partial<AppState>): void {
  Object.assign(state, patch);
  for (const sub of subscribers) {
    sub();
  }
}

export function useStore(): AppState {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  }, []);
  return state;
}
