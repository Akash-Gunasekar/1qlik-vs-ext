import { render } from 'preact';
import { App } from './App';
import { getState, setState } from './state/store';
import { onMessage, postMessage } from './vscodeApi';

onMessage((msg) => {
  const state = getState();
  switch (msg.type) {
    case 'messageUpdate': {
      const messages = state.messages.map((m) =>
        m.id === msg.requestId
          ? {
              ...m,
              content: msg.content,
              ...(msg.done && msg.model ? { model: msg.model } : {}),
              ...(msg.done && msg.usage ? { inputTokens: msg.usage.inputTokens, outputTokens: msg.usage.outputTokens } : {}),
            }
          : m
      );
      setState({ messages, pending: !msg.done });
      break;
    }

    case 'settingsData':
      setState({ provider: msg.provider, model: msg.model, providerEndpoint: msg.endpoint, hasApiKey: msg.hasApiKey, autoApprove: msg.autoApprove });
      break;

    case 'modelCatalog':
      setState({ modelCatalog: msg.models });
      break;

    case 'saveApiKeyResult':
      setState({
        apiKeySaveStatus: msg.ok ? 'saved' : 'error',
        hasApiKey: msg.ok ? true : state.hasApiKey,
      });
      break;

    case 'permissionRequest':
      setState({
        pendingPermissions: [
          ...state.pendingPermissions,
          { permId: msg.permId, action: msg.action, detail: msg.detail },
        ],
      });
      break;

    case 'fileChangeProposal':
      setState({ pendingFileChanges: [...state.pendingFileChanges, msg.proposal] });
      break;

    case 'activeFileChanged':
      setState({
        activeFile: msg.relativePath ? { name: msg.fileName ?? msg.relativePath, path: msg.relativePath } : null,
      });
      break;

    case 'mcpServersData':
      setState({ mcpServers: msg.keys });
      break;

    case 'mcpServerToolsData': {
      const { mcpServerTools } = getState();
      setState({ mcpServerTools: { ...mcpServerTools, [msg.serverKey]: { loading: false, tools: msg.tools } } });
      break;
    }

    case 'usageData':
      setState({ usageData: msg.entries });
      break;

    case 'error':
      console.error('[1qlik]', msg.message);
      break;
  }
});

const root = document.getElementById('root');
if (root) {
  render(<App />, root);
}

postMessage({ type: 'webviewReady' });
