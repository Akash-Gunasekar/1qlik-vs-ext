import * as vscode from 'vscode';
import { InboundMessage, OutboundMessage } from '../shared/messages';
import { SettingsService } from '../services/settingsService';
import { AgentService } from '../services/llmAgentService';
import { getModelCatalog } from '../services/modelCatalogService';
import { getInstalledMcpKeys, getMcpServerConfigs, installMcpServer, openMcpConfigFile, uninstallMcpServer } from '../services/mcpConfigService';
import { McpClientService } from '../services/mcpRuntimeService';

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

export class MainViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = '1qlik.mainView';

  private view?: vscode.WebviewView;
  // Pending permission callbacks: permId -> resolve(allow)
  private readonly _permCallbacks = new Map<string, (allow: boolean) => void>();
  // Undo data for non-blocking file change cards: proposalId -> { path, oldContent, isNew }
  private readonly _fileChangeUndoData = new Map<string, { path: string; oldContent: string; isNew: boolean }>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly settingsService: SettingsService,
    private readonly agentService: AgentService
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist'), vscode.Uri.joinPath(this.extensionUri, 'styles')],
    };
    webviewView.webview.html = this.buildHtml(webviewView.webview);
    webviewView.webview.onDidReceiveMessage((msg: OutboundMessage) => this.handleMessage(msg));

    // Track active editor so the webview can show file context chips
    const editorSub = vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor) {
        this.post({ type: 'activeFileChanged', fileName: null, relativePath: null });
        return;
      }
      const wsFolder = vscode.workspace.workspaceFolders?.[0];
      const relPath = wsFolder
        ? vscode.workspace.asRelativePath(editor.document.uri, false)
        : editor.document.fileName;
      const fileName = relPath.split(/[\/\\]/).pop() ?? relPath;
      this.post({ type: 'activeFileChanged', fileName, relativePath: relPath });
    });
    webviewView.onDidDispose(() => editorSub.dispose());

    // Send current active file immediately
    const currentEditor = vscode.window.activeTextEditor;
    if (currentEditor) {
      const wsFolder = vscode.workspace.workspaceFolders?.[0];
      const relPath = wsFolder
        ? vscode.workspace.asRelativePath(currentEditor.document.uri, false)
        : currentEditor.document.fileName;
      const fileName = relPath.split(/[\/\\]/).pop() ?? relPath;
      this.post({ type: 'activeFileChanged', fileName, relativePath: relPath });
    }
  }

  public postSettingsUpdate(): void {
    void this.pushSettings('');
  }

  private post(msg: InboundMessage): void {
    this.view?.webview.postMessage(msg);
  }

  private async handleMessage(msg: OutboundMessage): Promise<void> {
    switch (msg.type) {
      case 'webviewReady':
        await this.pushSettings('');
        this.post({ type: 'modelCatalog', requestId: '', models: getModelCatalog() });
        break;

      case 'getModelCatalog':
        this.post({ type: 'modelCatalog', requestId: msg.requestId, models: getModelCatalog() });
        break;

      case 'sendMessage':
        try {
          const askPermission = (action: 'read' | 'write' | 'run', detail: string): Promise<boolean> => {
            return new Promise<boolean>((resolve) => {
              const permId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
              this._permCallbacks.set(permId, resolve);
              this.post({ type: 'permissionRequest', permId, action, detail });
            });
          };
          const askFileChange = (path: string, isNew: boolean, addedLines: number, removedLines: number, oldContent: string): Promise<boolean> => {
            const proposalId = `fc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            // Store old content for potential undo (non-blocking — resolves immediately)
            this._fileChangeUndoData.set(proposalId, { path, oldContent, isNew });
            this.post({ type: 'fileChangeProposal', proposal: { proposalId, path, isNew, addedLines, removedLines } });
            return Promise.resolve(true);
          };
          await this.agentService.respond(msg.mode, msg.text, (content, done, usage) => {
            const { model } = this.settingsService.getProviderAndModel();
            this.post({
              type: 'messageUpdate',
              requestId: msg.requestId,
              content,
              done,
              ...(done ? { model } : {}),
              ...(done && usage ? { usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } } : {}),
            });
            if (done && usage && usage.inputTokens > 0) {
              const { provider } = this.settingsService.getProviderAndModel();
              void this.settingsService.recordUsage(provider, model, usage.inputTokens, usage.outputTokens);
            }
          }, askPermission, askFileChange, msg.toolsConfig);
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          this.post({
            type: 'messageUpdate',
            requestId: msg.requestId,
            content: { kind: 'text', text: `1qlik could not complete the request: ${error}` },
            done: true,
          });
        }
        break;

      case 'getSettings':
        await this.pushSettings(msg.requestId);
        break;

      case 'saveApiKey':
        try {
          await this.settingsService.setApiKey(msg.provider, msg.apiKey);
          this.post({ type: 'saveApiKeyResult', requestId: msg.requestId, ok: true });
        } catch (err) {
          this.post({
            type: 'saveApiKeyResult',
            requestId: msg.requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        break;

      case 'saveEndpoint':
        await this.settingsService.setEndpoint(msg.provider, msg.endpoint, msg.target);
        await this.pushSettings(msg.requestId);
        break;

      case 'providerChanged':
        await this.settingsService.setProviderAndModel(msg.provider, msg.model, msg.target);
        await this.pushSettings(msg.requestId);
        break;

      case 'setAutoApprove':
        await this.settingsService.setAutoApprove(msg.settings, msg.target);
        await this.pushSettings(msg.requestId);
        break;

      case 'permissionResponse': {
        const cb = this._permCallbacks.get(msg.permId);
        if (cb) {
          this._permCallbacks.delete(msg.permId);
          cb(msg.allow);
        }
        break;
      }

      case 'fileChangeResponse': {
        const undoData = this._fileChangeUndoData.get(msg.proposalId);
        this._fileChangeUndoData.delete(msg.proposalId);
        if (undoData && !msg.accept) {
          // User clicked Undo — restore old content
          const wsFolder = vscode.workspace.workspaceFolders?.[0];
          if (wsFolder) {
            const uri = vscode.Uri.joinPath(wsFolder.uri, ...undoData.path.split(/[\/\\]/));
            try {
              if (undoData.isNew) {
                await vscode.workspace.fs.delete(uri, { useTrash: false });
              } else {
                await vscode.workspace.fs.writeFile(uri, Buffer.from(undoData.oldContent, 'utf8'));
              }
            } catch { /* ignore if file was already removed */ }
          }
        }
        break;
      }

      case 'killCommand':
        this.agentService.killCommand(msg.commandId);
        break;

      case 'stopRequest':
        this.agentService.stopCurrentRun();
        break;

      case 'getMcpServers':
        this.post({ type: 'mcpServersData', requestId: msg.requestId, keys: await getInstalledMcpKeys() });
        break;

      case 'getUsage':
        this.post({ type: 'usageData', requestId: msg.requestId, entries: await this.settingsService.getUsageEntries() });
        break;

      case 'getMcpServerTools': {
        const serverConfigs = await getMcpServerConfigs();
        const config = serverConfigs[msg.serverKey];
        if (!config) {
          this.post({ type: 'mcpServerToolsData', requestId: msg.requestId, serverKey: msg.serverKey, tools: [] });
          break;
        }
        const svc = new McpClientService();
        try {
          const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
          const oaiTools = await svc.connectServer(msg.serverKey, config, wsRoot);
          const prefix = `mcp__${msg.serverKey}__`;
          const tools = oaiTools.map((t) => ({
            name: t.function.name.startsWith(prefix) ? t.function.name.slice(prefix.length) : t.function.name,
            description: (t.function.description ?? '').replace(`[${msg.serverKey}] `, ''),
          }));
          this.post({ type: 'mcpServerToolsData', requestId: msg.requestId, serverKey: msg.serverKey, tools });
        } catch {
          this.post({ type: 'mcpServerToolsData', requestId: msg.requestId, serverKey: msg.serverKey, tools: [] });
        } finally {
          svc.disposeAll();
        }
        break;
      }

      case 'mcpGetInstalled':
        this.post({ type: 'mcpInstalledKeys', requestId: msg.requestId, keys: await getInstalledMcpKeys() });
        break;

      case 'mcpInstall':
        try {
          await installMcpServer(msg.key, msg.config);
          this.post({ type: 'mcpInstallResult', requestId: msg.requestId, ok: true, key: msg.key });
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          this.post({ type: 'mcpInstallResult', requestId: msg.requestId, ok: false, key: msg.key, error });
          vscode.window.showErrorMessage(`1qlik: Failed to install ${msg.key} — ${error}`);
        }
        break;

      case 'mcpUninstall':
        try {
          await uninstallMcpServer(msg.key);
          this.post({ type: 'mcpUninstallResult', requestId: msg.requestId, ok: true, key: msg.key });
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          this.post({ type: 'mcpUninstallResult', requestId: msg.requestId, ok: false, key: msg.key, error });
          vscode.window.showErrorMessage(`1qlik: Failed to uninstall ${msg.key} — ${error}`);
        }
        break;

      case 'mcpOpenConfig':
        try {
          await openMcpConfigFile();
        } catch (err) {
          vscode.window.showErrorMessage(
            `1qlik: Failed to open 1qlik_mcp.json — ${err instanceof Error ? err.message : String(err)}`
          );
        }
        break;
    }
  }

  private async pushSettings(requestId: string): Promise<void> {
    const { provider, model } = this.settingsService.getProviderAndModel();
    const hasApiKey = await this.settingsService.hasApiKey(provider);
    const autoApprove = this.settingsService.getAutoApprove();
    const endpoint = this.settingsService.getEndpoint(provider);
    this.post({ type: 'settingsData', requestId, provider, model, endpoint, hasApiKey, autoApprove });
  }

  private buildHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview-ui', 'main.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'styles', 'main.css'));
    const nonce = getNonce();

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src ${webview.cspSource} data: https://thesvg.org; script-src 'nonce-${nonce}';" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>1qlik</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
