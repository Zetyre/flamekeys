import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import * as actions from './actions';
import { restoreSession, startAutosave } from './actions';
import { exampleProject } from './example';
import { startJobs } from './jobs';
import { store } from './store';
import './styles.css';

async function boot(): Promise<void> {
  const fresh = new URLSearchParams(location.search).has('fresh');
  const restored = fresh ? false : await restoreSession();
  // First run: the example opens with its coach marks.
  if (!restored) store.init(exampleProject(), { coach: 1 });
  startJobs();
  // For the end-to-end tests and for curious users in the console.
  (window as unknown as { __flamekeys: unknown }).__flamekeys = { store, actions };
  if (!fresh) startAutosave();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App firstRun={!restored} />
    </StrictMode>,
  );
}

void boot();
