import * as vscode from 'vscode';
import { AutoApproveSettings, DEFAULT_AUTO_APPROVE, Provider, UsageEntry } from '../shared/messages';

const USAGE_FILENAME = 'usage.json';

const SECRET_PREFIX = '1qlik.apiKey.';
const SETTINGS_DIR = '.1qlik';
const SETTINGS_FILENAME = 'settings.json';

interface SettingsFile {
  provider?: string;
  model?: string;
  autoApprove?: Partial<AutoApproveSettings>;
  endpoints?: Record<string, string>;
}

export class SettingsService {
  private _ws: SettingsFile = {};

  constructor(private readonly context: vscode.ExtensionContext) {
    // Load in background; by the time the webview sends webviewReady the file read will be done.
    void this._load();
  }

  // ── File helpers ──────────────────────────────────────────────────────────

  private get _settingsUri(): vscode.Uri | undefined {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!root) return undefined;
    return vscode.Uri.joinPath(root, SETTINGS_DIR, SETTINGS_FILENAME);
  }

  private async _load(): Promise<void> {
    const uri = this._settingsUri;
    if (!uri) return;
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      this._ws = JSON.parse(Buffer.from(bytes).toString('utf8')) as SettingsFile;
    } catch {
      // File doesn't exist yet — use in-memory defaults.
    }
  }

  private async _save(): Promise<void> {
    const uri = this._settingsUri;
    if (!uri) return;
    const dir = vscode.Uri.joinPath(uri, '..');
    await vscode.workspace.fs.createDirectory(dir);
    await vscode.workspace.fs.writeFile(
      uri,
      Buffer.from(JSON.stringify(this._ws, null, 2), 'utf8')
    );
  }

  // ── Provider / model ──────────────────────────────────────────────────────

  getProviderAndModel(): { provider: Provider; model: string } {
    if (this._settingsUri) {
      return {
        provider: (this._ws.provider as Provider | undefined) ?? 'anthropic',
        model: this._ws.model ?? '',
      };
    }
    // No workspace folder — fall back to VS Code global config.
    const cfg = vscode.workspace.getConfiguration('1qlik');
    return {
      provider: cfg.get<Provider>('provider', 'anthropic'),
      model: cfg.get<string>('model', ''),
    };
  }

  async setProviderAndModel(provider: Provider, model: string, target: 'workspace' | 'global'): Promise<void> {
    if (target === 'workspace' && this._settingsUri) {
      this._ws.provider = provider;
      this._ws.model = model;
      await this._save();
    } else {
      const cfg = vscode.workspace.getConfiguration('1qlik');
      await cfg.update('provider', provider, vscode.ConfigurationTarget.Global);
      await cfg.update('model', model, vscode.ConfigurationTarget.Global);
    }
  }

  // ── Auto-approve ──────────────────────────────────────────────────────────

  getAutoApprove(): AutoApproveSettings {
    if (this._settingsUri && this._ws.autoApprove) {
      return { ...DEFAULT_AUTO_APPROVE, ...this._ws.autoApprove };
    }
    // Fall back to VS Code config (global or no-workspace cases).
    const cfg = vscode.workspace.getConfiguration('1qlik.autoApprove');
    return {
      enableAutoApprove: cfg.get('enableAutoApprove', DEFAULT_AUTO_APPROVE.enableAutoApprove),
      readProjectFiles: cfg.get('readProjectFiles', DEFAULT_AUTO_APPROVE.readProjectFiles),
      readAllFiles: cfg.get('readAllFiles', DEFAULT_AUTO_APPROVE.readAllFiles),
      editProjectFiles: cfg.get('editProjectFiles', DEFAULT_AUTO_APPROVE.editProjectFiles),
      editAllFiles: cfg.get('editAllFiles', DEFAULT_AUTO_APPROVE.editAllFiles),
      executeSafeCommands: cfg.get('executeSafeCommands', DEFAULT_AUTO_APPROVE.executeSafeCommands),
      executeAllCommands: cfg.get('executeAllCommands', DEFAULT_AUTO_APPROVE.executeAllCommands),
      useBrowser: cfg.get('useBrowser', DEFAULT_AUTO_APPROVE.useBrowser),
      useMcpServers: cfg.get('useMcpServers', DEFAULT_AUTO_APPROVE.useMcpServers),
      enableNotifications: cfg.get('enableNotifications', DEFAULT_AUTO_APPROVE.enableNotifications),
      maxRequests: cfg.get('maxRequests', DEFAULT_AUTO_APPROVE.maxRequests),
    };
  }

  async setAutoApprove(settings: AutoApproveSettings, target: 'workspace' | 'global'): Promise<void> {
    if (target === 'workspace' && this._settingsUri) {
      this._ws.autoApprove = settings;
      await this._save();
    } else {
      const cfg = vscode.workspace.getConfiguration('1qlik.autoApprove');
      await Promise.all(
        (Object.keys(settings) as (keyof AutoApproveSettings)[]).map((key) =>
          cfg.update(key, settings[key], vscode.ConfigurationTarget.Global)
        )
      );
    }
  }

  // ── API keys (VS Code secret storage — unchanged) ─────────────────────────

  async getApiKey(provider: Provider): Promise<string | undefined> {
    return this.context.secrets.get(SECRET_PREFIX + provider);
  }

  async setApiKey(provider: Provider, key: string): Promise<void> {
    await this.context.secrets.store(SECRET_PREFIX + provider, key);
  }

  async hasApiKey(provider: Provider): Promise<boolean> {
    return (await this.getApiKey(provider)) !== undefined;
  }

  async clearApiKey(provider: Provider): Promise<void> {
    await this.context.secrets.delete(SECRET_PREFIX + provider);
  }

  // ── Provider endpoints ────────────────────────────────────────────────────

  getEndpoint(provider: string): string {
    return this._ws.endpoints?.[provider] ?? '';
  }

  async setEndpoint(provider: string, url: string, target: 'workspace' | 'global'): Promise<void> {
    if (target === 'workspace' && this._settingsUri) {
      this._ws.endpoints = { ...this._ws.endpoints, [provider]: url };
      await this._save();
    } else {
      const cfg = vscode.workspace.getConfiguration('1qlik');
      const cur = cfg.get<Record<string, string>>('endpoints', {});
      await cfg.update('endpoints', { ...cur, [provider]: url }, vscode.ConfigurationTarget.Global);
    }
  }

  // ── Usage tracking ────────────────────────────────────────────────────────

  private get _usageUri(): vscode.Uri | undefined {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!root) return undefined;
    return vscode.Uri.joinPath(root, SETTINGS_DIR, USAGE_FILENAME);
  }

  async getUsageEntries(): Promise<UsageEntry[]> {
    const uri = this._usageUri;
    if (!uri) return [];
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      return JSON.parse(Buffer.from(bytes).toString('utf8')) as UsageEntry[];
    } catch {
      return [];
    }
  }

  async recordUsage(provider: string, model: string, inputTokens: number, outputTokens: number): Promise<void> {
    const uri = this._usageUri;
    if (!uri) return;
    const entries = await this.getUsageEntries();
    const today = new Date().toISOString().slice(0, 10);
    const existing = entries.find((e) => e.date === today && e.model === model);
    if (existing) {
      existing.inputTokens += inputTokens;
      existing.outputTokens += outputTokens;
      existing.requests += 1;
    } else {
      entries.push({ date: today, provider, model, inputTokens, outputTokens, requests: 1 });
    }
    // Keep at most 90 days of history
    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const trimmed = entries.filter((e) => e.date >= cutoff);
    const dir = vscode.Uri.joinPath(uri, '..');
    await vscode.workspace.fs.createDirectory(dir);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(trimmed, null, 2), 'utf8'));
  }
}
