import { useState } from 'preact/hooks';
import { setState, useStore } from '../state/store';
import { IconChevronRight, IconPlus } from './icons';

interface MentionItem {
  id: string;
  label: string;
  token: string;
  action: 'add' | 'nav';
}

const MENTION_ITEMS: MentionItem[] = [
  { id: 'problems', label: 'Problems', token: '@Problems', action: 'add' },
  { id: 'terminal', label: 'Terminal', token: '@Terminal', action: 'add' },
  { id: 'git-commits', label: 'Git Commits', token: '@GitCommits', action: 'nav' },
  { id: 'add-folder', label: 'Add Folder', token: '@Folder', action: 'nav' },
  { id: 'add-file', label: 'Add File', token: '@File', action: 'nav' },
  { id: 'add-api-request', label: 'Add API Request', token: '@ApiRequest', action: 'nav' },
];

export function MentionMenu({ onInsert }: { onInsert: (token: string) => void }) {
  const { mentionMenuOpen } = useStore();
  const [url, setUrl] = useState('');

  if (!mentionMenuOpen) {
    return null;
  }

  const close = () => setState({ mentionMenuOpen: false });

  return (
    <div class="popup-overlay" onClick={close}>
      <div class="mention-menu" onClick={(e) => e.stopPropagation()}>
        <input
          type="text"
          class="mention-url-input"
          placeholder="Paste URL to fetch contents"
          value={url}
          onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && url.trim()) {
              onInsert(`@${url.trim()} `);
              setUrl('');
              close();
            }
          }}
        />
        {MENTION_ITEMS.map((item) => (
          <button
            key={item.id}
            class="mention-item"
            onClick={() => {
              onInsert(item.token + ' ');
              close();
            }}
          >
            <span>{item.label}</span>
            {item.action === 'add' ? <IconPlus size={14} /> : <IconChevronRight size={14} />}
          </button>
        ))}
      </div>
    </div>
  );
}
