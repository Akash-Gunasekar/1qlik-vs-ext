import { setState } from '../state/store';
import { IconGear, IconHistory, IconPerson, IconPlus } from './icons';

export function TopToolbar() {
  return (
    <div class="top-toolbar">
      <button title="New chat" onClick={() => setState({ messages: [] })}>
        <IconPlus />
      </button>
      <button title="History (coming soon)" disabled>
        <IconHistory />
      </button>
      <button title="Settings" onClick={() => setState({ settingsOpen: true })}>
        <IconGear />
      </button>
      <button title="Account (coming soon)" disabled>
        <IconPerson />
      </button>
    </div>
  );
}
