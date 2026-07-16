import { useEffect, useRef, useState } from 'preact/hooks';
import { MODES, TodoItem } from '../../shared/messages';
import { ChatMessage, getState, setState, useStore } from '../state/store';
import { newRequestId, postMessage } from '../vscodeApi';
import { IconAt, IconChevronDown, IconPrerequisites, IconSend, IconStop, IconTools, ModeIcon } from './icons';
import { ModeMenu } from './ModeMenu';
import { MentionMenu } from './MentionMenu';
import { AutoApproveMenu } from './AutoApproveMenu';
import { ToolsMenu } from './ToolsMenu';
import { ModelPicker } from './ModelPicker';

function getActiveTodos(messages: ChatMessage[]): TodoItem[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && m.content.kind === 'actionText' && m.content.todos?.length) {
      return m.content.todos;
    }
  }
  return [];
}

function TodoStrip({ todos, onDismiss }: { todos: TodoItem[]; onDismiss: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const done = todos.filter((t) => t.status === 'done').length;
  return (
    <div class="todo-strip">
      <div class="todo-strip-header" style="cursor:pointer" onClick={() => setCollapsed((v) => !v)}>
        <span class={`todo-header-chevron ${collapsed ? '' : 'open'}`}>›</span>
        <span class="todo-header-label">Todos</span>
        <span class="todo-header-count">({done}/{todos.length})</span>
        <button class="todo-strip-close" title="Dismiss" onClick={(e) => { e.stopPropagation(); onDismiss(); }}>✕</button>
      </div>
      {!collapsed && (
        <ul class="todo-list todo-list-compact">
          {todos.map((todo, i) => (
            <li key={i} class={`todo-item todo-${todo.status}`}>
              <span class="todo-icon" aria-hidden="true" />
              <span>{todo.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function InputBar() {
  const { mode, pending, messages, activeFile, contextFiles, todosVisible, toolsConfig, model, provider, modelCatalog, suggestedInput } = useStore();
  const [input, setInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Inject suggested prompt from home page chips
  useEffect(() => {
    if (suggestedInput) {
      setInput(suggestedInput);
      setState({ suggestedInput: '' });
      setTimeout(() => textareaRef.current?.focus(), 0);
    }
  }, [suggestedInput]);

  const modeDef = MODES.find((m) => m.id === mode) ?? MODES[MODES.length - 1];
  const activeTodos = pending ? getActiveTodos(messages) : [];
  const isInContext = activeFile ? contextFiles.some((f) => f.path === activeFile.path) : false;

  // Auto-grow the textarea to fit its content, up to the CSS max-height
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  const insertToken = (token: string) => {
    setInput((prev) => (prev ? `${prev} ${token}` : token));
  };

  const onInput = (e: Event) => {
    const value = (e.target as HTMLTextAreaElement).value;
    setInput(value);
    if (value.endsWith('@')) {
      setState({ mentionMenuOpen: true });
    }
  };

  const send = () => {
    let text = input.trim();
    if (!text || pending) return;
    // Prepend context file @mentions so the agent reads them first
    if (contextFiles.length > 0) {
      const mentions = contextFiles.map((f) => `@${f.path}`).join(' ');
      text = `${mentions}\n${text}`;
      setState({ contextFiles: [] });
    }
    const requestId = newRequestId();
    const { messages } = getState();
    setState({
      messages: [
        ...messages,
        { id: `${requestId}-u`, role: 'user', content: { kind: 'text', text: input.trim() } },
        { id: requestId, role: 'assistant', mode, content: { kind: 'text', text: '' } },
      ],
      pending: true,
      todosVisible: true,
    });
    postMessage({ type: 'sendMessage', requestId, mode, text, toolsConfig: getState().toolsConfig });
    setInput('');
  };

  const stop = () => {
    postMessage({ type: 'stopRequest' });
  };

  const addFileToContext = () => {
    if (!activeFile || isInContext) return;
    setState({ contextFiles: [...getState().contextFiles, activeFile] });
  };

  const removeFileFromContext = (path: string) => {
    setState({ contextFiles: getState().contextFiles.filter((f) => f.path !== path) });
  };

  return (
    <div class="input-bar">
      <ModeMenu />
      <MentionMenu onInsert={insertToken} />
      <AutoApproveMenu />
      <ToolsMenu />
      <ModelPicker />
      <div class="input-bar-inner">

      {/* ── Todo strip (shown while agent is running) ── */}
      {activeTodos.length > 0 && todosVisible && (
        <TodoStrip todos={activeTodos} onDismiss={() => setState({ todosVisible: false })} />
      )}

      {/* ── Context file chips ── */}
      {contextFiles.length > 0 && (
        <div class="context-chips">
          {contextFiles.map((f) => (
            <span key={f.path} class="file-chip">
              <span class="file-chip-name">{f.name}</span>
              <button class="file-chip-remove" title="Remove from context" onClick={() => removeFileFromContext(f.path)}>✕</button>
            </span>
          ))}
        </div>
      )}

      <div class="input-composer">
        <textarea
          ref={textareaRef}
          value={input}
          placeholder={modeDef.placeholder}
          onInput={onInput}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div class="input-bar-footer">
          <button class="mode-pill" onClick={() => setState({ modeMenuOpen: true })}>
            <ModeIcon mode={mode} size={14} />
            <span>{modeDef.label}</span>
            <IconChevronDown size={14} />
          </button>
          {/* Model pill */}
          {(() => {
            const entry = modelCatalog.find((m) => m.id === model);
            const shortName = entry
              ? entry.name.replace(/^[^:]+:\s*/, '')
              : model
              ? model.split('/').pop() ?? model
              : provider || 'Model';
            const ctx = entry?.contextLength
              ? entry.contextLength >= 1_000_000
                ? `${Math.round(entry.contextLength / 1_000_000)}M`
                : `${Math.round(entry.contextLength / 1000)}K`
              : '';
            return (
              <button
                class="model-pill"
                title="Switch model"
                onClick={() => setState({ modelPickerOpen: true })}
              >
                <span class="model-pill-name">{shortName}</span>
                {ctx && <span class="model-pill-ctx">{ctx}</span>}
                <IconChevronDown size={12} />
              </button>
            );
          })()}
          {/* Active workspace file pill */}
          {activeFile && (
            <span class={`file-chip active-file-chip ${isInContext ? 'in-context' : ''}`}>
              <span class="file-chip-name">{activeFile.name}</span>
              {isInContext ? (
                <button class="file-chip-remove" title="Remove from context" onClick={() => removeFileFromContext(activeFile.path)}>−</button>
              ) : (
                <button class="file-chip-add" title="Add to context" onClick={addFileToContext}>+</button>
              )}
            </span>
          )}
          <div class="input-bar-actions">
            <button title="Add context" onClick={() => setState({ mentionMenuOpen: true })}>
              <IconAt size={16} />
            </button>
            <button title="Configure tools" onClick={() => {
              const { mcpServers } = getState();
              if (mcpServers.length === 0) postMessage({ type: 'getMcpServers', requestId: '' });
              setState({ toolsMenuOpen: true });
            }}>
              <IconTools size={16} />
            </button>
            <button title="Auto-approve settings" onClick={() => setState({ autoApproveMenuOpen: true })}>
              <IconPrerequisites size={16} />
            </button>
            {pending ? (
              <button title="Stop" class="send-button stop-button" onClick={stop}>
                <IconStop size={16} />
              </button>
            ) : (
              <button title="Send" class="send-button" onClick={send} disabled={!input.trim()}>
                <IconSend size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
