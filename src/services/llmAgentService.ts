import { ChatContent, ModeId, ToolsConfig } from '../shared/messages';
import { SettingsService } from './settingsService';
import { AgentRuntime, FileChangeRequester, PermissionRequester, UsageInfo } from './agentRuntime';

export interface AgentService {
  respond(
    mode: ModeId,
    text: string,
    onUpdate: (content: ChatContent, done: boolean, usage?: UsageInfo) => void,
    askPermission: PermissionRequester,
    askFileChange: FileChangeRequester,
    toolsConfig?: ToolsConfig
  ): Promise<void>;
  killCommand(commandId: string): void;
  stopCurrentRun(): void;
}

export class LlmAgentService implements AgentService {
  private readonly runtime: AgentRuntime;

  constructor(settingsService: SettingsService) {
    this.runtime = new AgentRuntime(settingsService);
  }

  respond(
    mode: ModeId,
    text: string,
    onUpdate: (content: ChatContent, done: boolean, usage?: UsageInfo) => void,
    askPermission: PermissionRequester,
    askFileChange: FileChangeRequester,
    toolsConfig?: ToolsConfig
  ): Promise<void> {
    return this.runtime.run(mode, text, onUpdate, askPermission, askFileChange, toolsConfig);
  }

  killCommand(commandId: string): void {
    this.runtime.killCommand(commandId);
  }

  stopCurrentRun(): void {
    this.runtime.stopCurrentRun();
  }
}