import { ChevronDown, ListChecks, Sparkles, SunMoon, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import type { Todo } from '../contracts.ts';
import { todoSchema } from '../contracts.ts';
import { errorMessage, getJson } from './api.ts';
import { ChatPanel } from './chat.tsx';
import { TodoBoard } from './todos.tsx';
import './styles.css';

function App() {
  const [chatOpen, setChatOpen] = useState(false);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    try {
      const list = await getJson('/api/todos', z.array(todoSchema));
      if (request === latest.current) {
        setTodos(list);
        setLoadError('');
      }
    } catch (error) {
      if (request === latest.current)
        setLoadError(errorMessage(error, 'Todo一覧を読み込めませんでした。'));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand">
            <span>
              <ListChecks size={21} />
            </span>
            Todo
          </div>
          <label className="theme-picker">
            <SunMoon size={16} aria-hidden="true" />
            <select
              aria-label="表示テーマ"
              defaultValue={document.documentElement.dataset.theme ?? 'system'}
              onChange={(event) => {
                const theme = event.currentTarget.value;
                document.documentElement.dataset.theme = theme;
                try {
                  localStorage.setItem('todo-theme', theme);
                } catch {
                  // The selected theme still applies to the current page.
                }
              }}
            >
              <option value="system">システム</option>
              <option value="light">ライト</option>
              <option value="dark">ダーク</option>
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </label>
        </div>
      </header>
      <main className="workspace">
        <TodoBoard
          todos={todos}
          loading={loading}
          loadError={loadError}
          refresh={refresh}
        />
        <button
          type="button"
          className="button primary mobile-chat-toggle"
          aria-controls="chat-panel"
          aria-expanded={chatOpen}
          onClick={() => setChatOpen(!chatOpen)}
        >
          {chatOpen ? <X size={17} /> : <Sparkles size={17} />}
          {chatOpen ? 'チャットを閉じる' : 'チャットを開く'}
        </button>
        <ChatPanel onTodoChange={refresh} open={chatOpen} />
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing app root');
createRoot(root).render(<App />);
