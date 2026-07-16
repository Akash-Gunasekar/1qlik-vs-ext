import { useEffect, useRef, useState } from 'preact/hooks';
import { ChatContent, FileChangeProposal, LogLineData, TodoItem } from '../../shared/messages';
import { useStore, setState, getState } from '../state/store';
import { newRequestId, postMessage } from '../vscodeApi';
import { HeroConstellation } from '../components/HeroConstellation';
import { IconCopy, IconRetry } from '../components/icons';

// ── Full-featured markdown renderer ──────────────────────────────────────────
function mdToHtml(text: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/~~(.+?)~~/g, '<del>$1</del>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  // ── Pre-pass: extract fenced code blocks ───────────────────────────────────
  // Replace them with placeholders so inner content is never inline-processed.
  const blocks: string[] = [];
  const withPlaceholders = text.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const langId = lang.trim().toLowerCase();
    const escaped = esc(code.replace(/\n$/, ''));
    let block: string;
    if (langId === 'mermaid') {
      block = `<div class="code-block mermaid-block"><div class="code-block-header"><span class="code-lang">mermaid</span></div><pre class="mermaid-src">${escaped}</pre></div>`;
    } else {
      const label = langId || 'code';
      block = `<div class="code-block"><div class="code-block-header"><span class="code-lang">${esc(label)}</span></div><pre><code class="lang-${esc(langId)}">${escaped}</code></pre></div>`;
    }
    blocks.push(block);
    return `\x00BLOCK${blocks.length - 1}\x00`;
  });

  const lines = withPlaceholders.split('\n');
  const out: string[] = [];
  let inUl = false;
  let inOl = false;
  let inTable = false;
  let pendingBlank = false;

  const closeList = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };
  const closeTable = () => {
    if (inTable) { out.push('</tbody></table>'); inTable = false; }
  };
  const closeAll = () => { closeList(); closeTable(); };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Block placeholder
    const ph = line.match(/^\x00BLOCK(\d+)\x00$/);
    if (ph) {
      closeAll(); pendingBlank = false;
      out.push(blocks[parseInt(ph[1], 10)]);
      i++; continue;
    }

    // Headings
    const h = line.match(/^(#{1,3}) (.+)/);
    if (h) {
      closeAll(); pendingBlank = false;
      const tag = `h${h[1].length}`;
      out.push(`<${tag}>${inline(h[2])}</${tag}>`);
      i++; continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      closeAll(); out.push('<hr>'); pendingBlank = false; i++; continue;
    }

    // Table row detection: | ... |
    if (/^\|.+\|/.test(line)) {
      closeList(); pendingBlank = false;
      const cells = line.split('|').slice(1, -1).map(c => c.trim());
      // Detect separator row (---|---)
      const isSep = cells.every(c => /^[-:]+$/.test(c));
      if (isSep) {
        // separator — already opened thead on previous row, now switch to tbody
        out.push('</thead><tbody>');
        i++; continue;
      }
      if (!inTable) {
        closeTable();
        out.push('<table><thead>');
        inTable = true;
        out.push(`<tr>${cells.map(c => `<th>${inline(c)}</th>`).join('')}</tr>`);
      } else {
        out.push(`<tr>${cells.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`);
      }
      i++; continue;
    } else if (inTable) {
      closeTable();
    }

    // Unordered list
    const ul = line.match(/^[-*] (.+)/);
    if (ul) {
      closeTable();
      if (!inUl) { if (inOl) { out.push('</ol>'); inOl = false; } out.push('<ul>'); inUl = true; }
      pendingBlank = false;
      out.push(`<li>${inline(ul[1])}</li>`);
      i++; continue;
    }

    // Ordered list
    const ol = line.match(/^\d+\. (.+)/);
    if (ol) {
      closeTable();
      if (!inOl) { if (inUl) { out.push('</ul>'); inUl = false; } out.push('<ol>'); inOl = true; }
      pendingBlank = false;
      out.push(`<li>${inline(ol[1])}</li>`);
      i++; continue;
    }

    // Blank line
    if (line.trim() === '') {
      closeAll(); pendingBlank = true; i++; continue;
    }

    // Regular paragraph line
    closeAll();
    if (pendingBlank && out.length > 0) { out.push('<p>'); pendingBlank = false; }
    else if (out.length > 0 && !out[out.length - 1].endsWith('>')) { out.push('<br>'); }
    out.push(inline(line));
    i++;
  }
  closeAll();
  return out.join('');
}

type LineGroup = { kind: 'thought'; lines: LogLineData[] } | { kind: 'single'; line: LogLineData };

function groupLines(lines: LogLineData[]): LineGroup[] {
  const groups: LineGroup[] = [];
  for (const line of lines) {
    const last = groups[groups.length - 1];
    if (line.status === 'thought' && last?.kind === 'thought') {
      last.lines.push(line);
    } else if (line.status === 'thought') {
      groups.push({ kind: 'thought', lines: [line] });
    } else {
      groups.push({ kind: 'single', line });
    }
  }
  return groups;
}

function summarize(text: string, maxWords = 8): string {
  const words = text.trim().split(/\s+/);
  return words.length <= maxWords ? text.trim() : words.slice(0, maxWords).join(' ') + '…';
}

const ACTION_ICON: Record<string, string> = { read: '📄', write: '✏️', run: '▶️' };
const ACTION_LABEL: Record<string, string> = { read: 'Read file', write: 'Write file', run: 'Run command' };

function FileChangesGroup({ proposals }: { proposals: FileChangeProposal[] }) {
  const [open, setOpen] = useState(false);

  const totalAdded   = proposals.reduce((s, p) => s + p.addedLines,   0);
  const totalRemoved = proposals.reduce((s, p) => s + p.removedLines, 0);

  const keepAll = () => {
    for (const p of proposals) {
      setState({ pendingFileChanges: getState().pendingFileChanges.filter((fc) => fc.proposalId !== p.proposalId) });
      postMessage({ type: 'fileChangeResponse', proposalId: p.proposalId, accept: true });
    }
  };

  const undoAll = () => {
    for (const p of proposals) {
      setState({ pendingFileChanges: getState().pendingFileChanges.filter((fc) => fc.proposalId !== p.proposalId) });
      postMessage({ type: 'fileChangeResponse', proposalId: p.proposalId, accept: false });
    }
  };

  return (
    <div class="fc-group">
      <div class="fc-group-header">
        <button class="fc-group-toggle" onClick={() => setOpen((o) => !o)}>
          <span class={`fc-group-chevron ${open ? 'open' : ''}`}>›</span>
          <span class="fc-group-title">{proposals.length} file{proposals.length !== 1 ? 's' : ''} changed</span>
          <span class="fc-group-stats">
            <span class="diff-added">+{totalAdded}</span>
            {' '}
            <span class="diff-removed">-{totalRemoved}</span>
          </span>
        </button>
        <div class="fc-group-actions">
          <button class="fc-btn fc-keep" onClick={keepAll}>Keep</button>
          <button class="fc-btn fc-undo" onClick={undoAll}>Undo</button>
        </div>
      </div>
      {open && (
        <div class="fc-group-list">
          {proposals.map((p) => (
            <div key={p.proposalId} class="fc-group-item">
              <span class="fc-item-badge">{p.isNew ? 'N' : 'M'}</span>
              <span class="fc-item-name">{p.path.split(/[\\/]/).pop()}</span>
              <span class="fc-item-path">{p.path}</span>
              <span class="fc-item-stats">
                <span class="diff-added">+{p.addedLines}</span>
                {' '}
                <span class="diff-removed">-{p.removedLines}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PermissionCard({ permId, action, detail }: { permId: string; action: string; detail: string }) {
  const respond = (allow: boolean) => {
    setState({ pendingPermissions: getState().pendingPermissions.filter((p) => p.permId !== permId) });
    postMessage({ type: 'permissionResponse', permId, allow });
  };
  return (
    <div class="perm-card">
      <div class="perm-card-header">
        <span class="perm-icon" aria-hidden="true">{ACTION_ICON[action] ?? '❓'}</span>
        <span class="perm-action">{ACTION_LABEL[action] ?? action}</span>
      </div>
      <div class="perm-detail">{detail}</div>
      <div class="perm-buttons">
        <button class="perm-btn perm-allow" onClick={() => respond(true)}>Allow</button>
        <button class="perm-btn perm-deny" onClick={() => respond(false)}>Deny</button>
      </div>
    </div>
  );
}

function TodoChecklist({ todos }: { todos: TodoItem[] }) {
  const doneCount = todos.filter((t) => t.status === 'done').length;
  const [open, setOpen]           = useState(true); // expanded by default
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <div class="todo-block">
      <div class="todo-header" onClick={() => setOpen((o) => !o)}>
        <span class={`todo-header-chevron ${open ? 'open' : ''}`}>›</span>
        <span class="todo-header-label">Todos</span>
        <span class="todo-header-count">({doneCount}/{todos.length})</span>
        <button
          class="todo-close"
          title="Dismiss"
          onClick={(e) => { e.stopPropagation(); setDismissed(true); }}
        >✕</button>
      </div>
      {open && (
        <ul class="todo-list">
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

function LineGroupView({ group, isLast }: { group: LineGroup; isLast: boolean }) {
  if (group.kind === 'single') {
    const line = group.line;
    const hasResult = !!line.result;
    const [expanded, setExpanded] = useState(false);
    return (
      <li class={`agent-log-line log-${line.status}${hasResult ? ' log-expandable' : ''}`}>
        <span class="log-line-main" onClick={hasResult ? () => setExpanded((v) => !v) : undefined}>
          {line.status === 'running' && <span class="log-spinner" aria-hidden="true" />}
          {line.status === 'done' && <span class="log-icon-done" aria-hidden="true">✓</span>}
          {line.status === 'error' && <span class="log-icon-error" aria-hidden="true">✗</span>}
          {line.text}
          {hasResult && (
            <span class={`log-result-chevron ${expanded ? 'open' : ''}`} aria-hidden="true">›</span>
          )}
          {line.status === 'running' && line.commandId && (
            <button
              class="log-kill-btn"
              title="Stop command"
              aria-label="Stop command"
              onClick={(e) => { e.stopPropagation(); postMessage({ type: 'killCommand', commandId: line.commandId! }); }}
            >■</button>
          )}
        </span>
        {hasResult && expanded && (
          <pre class="log-result-panel">{line.result}</pre>
        )}
      </li>
    );
  }

  const first = group.lines[0];
  const title = first.title ?? summarize(first.text);
  return (
    <li class="agent-log-line log-thought-group">
      <details open={isLast}>
        <summary>Analyzed {title}</summary>
        <ul class="thought-sublist">
          {group.lines.map((line, i) => (
            <li key={i}>{line.text}</li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function LogLines({ lines }: { lines: LogLineData[] }) {
  const groups = groupLines(lines);
  return (
    <ul class="agent-log">
      {groups.map((group, i) => (
        <LineGroupView key={i} group={group} isLast={i === groups.length - 1} />
      ))}
    </ul>
  );
}

function ContentView({ content }: { content: ChatContent }) {
  switch (content.kind) {
    case 'text':
      return <div class="md-content" dangerouslySetInnerHTML={{ __html: mdToHtml(content.text) }} />;
    case 'steps':
      return (
        <ol class="plan-steps">
          {content.steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      );
    case 'log':
      return <LogLines lines={content.lines} />;
    case 'actionText':
      return (
        <div>
          {content.todos && content.todos.length > 0 && <TodoChecklist todos={content.todos} />}
          <LogLines lines={content.lines} />
          {content.text && (
            <div class="agent-answer md-content" dangerouslySetInnerHTML={{ __html: mdToHtml(content.text) }} />
          )}
        </div>
      );
    case 'list':
      return (
        <div class="content-list">
          <div class="content-list-title">{content.title}</div>
          <ul>
            {content.items.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      );
  }
}

export function ChatTranscript() {
  const { messages, pending, pendingPermissions, pendingFileChanges } = useStore();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, pending, pendingPermissions, pendingFileChanges]);

  if (messages.length === 0 && pendingPermissions.length === 0 && pendingFileChanges.length === 0) {
    return (
      <div class="home-page">

        {/* Title */}
        <h1 class="home-title">
          <span class="home-title-brand">Valtech</span>{' '}
          <span>Retail Connected Intelligence</span>
        </h1>

        {/* Hero */}
        <div class="hero-section">
          <div class="hero-side hero-side-left">
            <span>MULTI-AGENT</span>
            <span>ORCHESTRATION</span>
            <span>FABRIC</span>
          </div>

          <HeroConstellation size={220} />

          <div class="hero-side hero-side-right">
            <span>AUDIT-READY</span>
            <span>BY DESIGN</span>
            <span>ON YOUR EDGE</span>
          </div>
        </div>

        {/* Powered-by strip */}
        <p class="hero-powered">
          Covering the full <strong>SDLC &amp; STLC</strong> &mdash; planning, development, testing, release &amp; operations.
        </p>

        {/* Suggestion prompts */}
        <div class="suggestions-block">
          <div class="suggestions-label">Start new session</div>
          <div class="suggestions-list">
            {[
              "Explore my codebase and diagram how it works",
              "Write tests for my most critical code paths",
              "Review my latest changes and suggest improvements",
              "Generate a test plan for the current workspace",
            ].map((prompt) => (
              <button key={prompt} class="suggestion-chip" onClick={() => setState({ suggestedInput: prompt })}>{prompt}</button>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div class="home-footer">
          <div class="home-footer-row">
            <span class="home-footer-label">Publisher</span>
            <span class="home-footer-value">Akash Gunasekar &middot; Valtech</span>
          </div>
          <div class="home-footer-row">
            <span class="home-footer-label">License</span>
            <span class="home-footer-value">Proprietary &mdash; Valtech internal use only</span>
          </div>
          <div class="home-footer-row">
            <span class="home-footer-label">Version</span>
            <span class="home-footer-value">0.1.0</span>
          </div>
        </div>

      </div>
    );
  }

  return (
    <div class="message-list">
      {messages.map((m, i) => {
        const isLastPendingEmpty =
          m.role === 'assistant' && pending && i === messages.length - 1 && m.content.kind === 'text' && m.content.text === '';
        const showActions = m.role === 'assistant' && !(pending && i === messages.length - 1);

        const handleCopy = () => {
          const extractText = (c: ChatContent): string => {
            if (c.kind === 'text') return c.text;
            if (c.kind === 'actionText') return c.text;
            if (c.kind === 'log') return c.lines.map((l) => l.text).join('\n');
            if (c.kind === 'steps') return c.steps.join('\n');
            if (c.kind === 'list') return `${c.title}\n${c.items.join('\n')}`;
            return '';
          };
          void navigator.clipboard.writeText(extractText(m.content));
        };

        const handleRetry = () => {
          const allMsgs = getState().messages;
          const msgIdx = allMsgs.findIndex((x) => x.id === m.id);
          const userMsg = [...allMsgs.slice(0, msgIdx)].reverse().find((x) => x.role === 'user');
          if (!userMsg || userMsg.content.kind !== 'text') return;
          const requestId = newRequestId();
          setState({
            messages: [
              ...allMsgs.slice(0, msgIdx),
              { id: requestId, role: 'assistant', content: { kind: 'text', text: '' } },
            ],
            pending: true,
          });
          postMessage({ type: 'sendMessage', requestId, mode: getState().mode, text: userMsg.content.text, toolsConfig: getState().toolsConfig });
        };

        const fmtTokens = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);

        const modelLabel = m.model
          ? m.model.split('/').pop()?.replace(/:free$/, '') ?? ''
          : '';
        const hasMeta = showActions && (modelLabel || m.inputTokens);

        return (
          <div key={m.id} class={`message message-${m.role}`}>
            {isLastPendingEmpty ? <span class="typing-dot">…</span> : <ContentView content={m.content} />}
            {hasMeta && (
              <div class="msg-footer">
                <div class="msg-actions">
                  <button class="msg-action-btn" title="Copy response" onClick={handleCopy}>
                    <IconCopy size={13} />
                  </button>
                  <button class="msg-action-btn" title="Retry" onClick={handleRetry}>
                    <IconRetry size={13} />
                  </button>
                </div>
                <div class="msg-meta">
                  {modelLabel && <span class="msg-meta-model">{modelLabel}</span>}
                  {modelLabel && m.inputTokens ? <span class="msg-meta-sep">•</span> : null}
                  {m.inputTokens ? (
                    <span class="msg-meta-tokens">↑{fmtTokens(m.inputTokens)} ↓{fmtTokens(m.outputTokens ?? 0)}</span>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        );
      })}
      {pendingPermissions.map((p) => (
        <PermissionCard key={p.permId} permId={p.permId} action={p.action} detail={p.detail} />
      ))}
      {pendingFileChanges.length > 0 && (
        <FileChangesGroup proposals={pendingFileChanges} />
      )}
      <div ref={bottomRef} style="height: 1px" />
    </div>
  );
}
