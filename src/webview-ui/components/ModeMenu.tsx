import { MODES } from '../../shared/messages';
import { setState, useStore } from '../state/store';
import { ModeIcon } from './icons';

export function ModeMenu() {
  const { modeMenuOpen, mode } = useStore();
  if (!modeMenuOpen) {
    return null;
  }

  const groups = ['Modes', 'Custom Agents'] as const;

  return (
    <div class="popup-overlay" onClick={() => setState({ modeMenuOpen: false })}>
      <div class="mode-menu" onClick={(e) => e.stopPropagation()}>
        {groups.map((group) => {
          const items = MODES.filter((m) => m.group === group);
          if (items.length === 0) {
            return null;
          }
          return (
            <div class="menu-group" key={group}>
              <div class="menu-group-label">{group}</div>
              {items.map((item) => (
                <button
                  key={item.id}
                  class={`menu-item ${mode === item.id ? 'active' : ''}`}
                  onClick={() => setState({ mode: item.id, modeMenuOpen: false })}
                >
                  <ModeIcon mode={item.id} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
