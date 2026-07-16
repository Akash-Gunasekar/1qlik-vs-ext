import * as vscode from 'vscode';
import { McpServerConfig } from '../shared/messages';

interface McpConfigFile {
  servers?: Record<string, McpServerConfig>;
}

function getConfigPaths(): { dirUri: vscode.Uri; fileUri: vscode.Uri } {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error('Open a workspace folder to install MCP servers — 1qlik writes to .1qlik/1qlik_mcp.json.');
  }
  const dirUri = vscode.Uri.joinPath(folder.uri, '.1qlik');
  const fileUri = vscode.Uri.joinPath(dirUri, '1qlik_mcp.json');
  return { dirUri, fileUri };
}

async function readConfig(fileUri: vscode.Uri): Promise<McpConfigFile> {
  try {
    const bytes = await vscode.workspace.fs.readFile(fileUri);
    const text = Buffer.from(bytes).toString('utf8').trim();
    if (!text) {
      return { servers: {} };
    }
    const parsed = JSON.parse(text) as McpConfigFile;
    return { servers: parsed.servers ?? {} };
  } catch (err) {
    if (err instanceof vscode.FileSystemError && err.code === 'FileNotFound') {
      return { servers: {} };
    }
    throw err;
  }
}

async function writeConfig(dirUri: vscode.Uri, fileUri: vscode.Uri, data: McpConfigFile): Promise<void> {
  await vscode.workspace.fs.createDirectory(dirUri);
  const text = JSON.stringify(data, null, 2) + '\n';
  await vscode.workspace.fs.writeFile(fileUri, Buffer.from(text, 'utf8'));
}

export async function getInstalledMcpKeys(): Promise<string[]> {
  try {
    const { fileUri } = getConfigPaths();
    const file = await readConfig(fileUri);
    return Object.keys(file.servers ?? {});
  } catch {
    return [];
  }
}

export async function installMcpServer(key: string, config: McpServerConfig): Promise<void> {
  const { dirUri, fileUri } = getConfigPaths();
  const file = await readConfig(fileUri);
  file.servers = { ...(file.servers ?? {}), [key]: config };
  await writeConfig(dirUri, fileUri, file);
}

export async function uninstallMcpServer(key: string): Promise<void> {
  const { dirUri, fileUri } = getConfigPaths();
  const file = await readConfig(fileUri);
  if (!file.servers || !(key in file.servers)) {
    return;
  }
  const remaining: Record<string, McpServerConfig> = {};
  for (const [k, v] of Object.entries(file.servers)) {
    if (k !== key) {
      remaining[k] = v;
    }
  }
  file.servers = remaining;
  await writeConfig(dirUri, fileUri, file);
}

/** Return the full server config map from .1qlik/1qlik_mcp.json. */
export async function getMcpServerConfigs(): Promise<Record<string, McpServerConfig>> {
  try {
    const { fileUri } = getConfigPaths();
    const file = await readConfig(fileUri);
    return file.servers ?? {};
  } catch {
    return {};
  }
}

export async function openMcpConfigFile(): Promise<void> {
  const { dirUri, fileUri } = getConfigPaths();
  try {
    await vscode.workspace.fs.stat(fileUri);
  } catch {
    await writeConfig(dirUri, fileUri, { servers: {} });
  }
  const doc = await vscode.workspace.openTextDocument(fileUri);
  await vscode.window.showTextDocument(doc);
}
