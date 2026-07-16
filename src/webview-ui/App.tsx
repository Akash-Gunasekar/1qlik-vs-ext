import { TopToolbar } from './components/TopToolbar';
import { InputBar } from './components/InputBar';
import { ChatTranscript } from './views/ChatTranscript';
import { SettingsPage } from './views/SettingsPage';
import { useStore } from './state/store';

export function App() {
  const { settingsOpen } = useStore();

  if (settingsOpen) {
    return (
      <div class="app">
        <SettingsPage />
      </div>
    );
  }

  return (
    <div class="app">
      <TopToolbar />
      <div class="panel-container">
        <ChatTranscript />
      </div>
      <InputBar />
    </div>
  );
}
