import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import * as actions from './actions';
import { restoreSession, startAutosave } from './actions';
import { exampleProject } from './example';
import { previewDebug } from './components/Viewport';
import * as debug from './debug';
import { startEfficiency } from './efficiency';
import { startJobs } from './jobs';
import { loadLibrary } from './library';
import { store } from './store';
import './styles.css';

async function boot(): Promise<void> {
  const fresh = new URLSearchParams(location.search).has('fresh');
  const restored = fresh ? false : await restoreSession();
  // First run: the example opens with its coach marks.
  if (!restored) store.init(exampleProject(), { coach: 1 });
  startJobs();
  await loadLibrary();
  startEfficiency();
  // For the end-to-end tests and for curious users in the console.
  (window as unknown as { __flamekeys: unknown }).__flamekeys = { store, actions, preview: previewDebug, debug };
  if (!fresh) startAutosave();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App firstRun={!restored} />
    </StrictMode>,
  );
  // First run: the example is already moving.
  if (!restored && !fresh) actions.play(true);
}

void boot();
