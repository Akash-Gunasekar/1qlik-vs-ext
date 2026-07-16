import * as vscode from 'vscode';
import { MainViewProvider } from './panels/MainViewProvider';
import { SettingsService } from './services/settingsService';
import { LlmAgentService } from './services/llmAgentService';
import { getModelCatalog } from './services/modelCatalogService';
import { Provider } from './shared/messages';

export function activate(context: vscode.ExtensionContext): void {
  const settingsService = new SettingsService(context);
  const agentService = new LlmAgentService(settingsService);

  const mainViewProvider = new MainViewProvider(context.extensionUri, settingsService, agentService);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(MainViewProvider.viewId, mainViewProvider)
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('1qlik.openSettings', async () => {
      await vscode.commands.executeCommand('workbench.view.extension.1qlik');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('1qlik.setApiKey', async () => {
      const providers = [...new Set(getModelCatalog().map((m) => m.provider))].sort();
      const provider = await vscode.window.showQuickPick(providers, {
        placeHolder: 'Select the LLM provider to set an API key for',
      });
      if (!provider) {
        return;
      }
      const apiKey = await vscode.window.showInputBox({
        prompt: `Enter API key for ${provider}`,
        password: true,
        ignoreFocusOut: true,
      });
      if (!apiKey) {
        return;
      }
      await settingsService.setApiKey(provider as Provider, apiKey);
      mainViewProvider.postSettingsUpdate();
      vscode.window.showInformationMessage(`1qlik: API key saved for ${provider}.`);
    })
  );
}

export function deactivate(): void {
  // no-op
}
