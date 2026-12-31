import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, setDropHandler } from './App';
import { soundState, startAudio } from './audio';
import { MidiDialog, musicDrop } from './components/Music';
import { registerDialog } from './components/Dialogs';
import { Crash } from './components/Crash';
import { CalibrateDialog } from './components/Calibrate';
import { TipsDialog, WelcomeDialog } from './components/Tips';
import { timelineProbe } from './components/Timeline';
import { addStateFrom, startMorph } from './components/Morph';
import { startCalibration } from './calibration';
import { synthChaos } from '../core/synth';
import * as actions from './actions';
import { restoreSession, startAutosave } from './actions';
import { exampleProject } from './example';
import { previewDebug } from './components/Viewport';
import * as debug from './debug';
import * as tips from './tips';
import { startEfficiency } from './efficiency';
import { startJobs } from './jobs';
import { loadLibrary } from './library';
import { store } from './store';
import './styles.css';

async function boot(): Promise<void> {
  const fresh = new URLSearchParams(location.search).has('fresh');
  if (!fresh) await startCalibration();
  const restored = fresh ? false : await restoreSession();
  // First run: the example opens. `?fresh` (the tests) gets it still, with nothing over it.
  if (!restored) store.init(exampleProject());
  await tips.startTips(fresh);
  // First run: the welcome screen, over the moving example.
  if (!restored && !fresh && tips.getTips().on) store.ui({ dialog: { type: 'welcome' } });
  startJobs();
  await loadLibrary();
  startEfficiency();
  startAudio();
  setDropHandler(musicDrop);
  startMorph();
  registerDialog('calibrate', () => <CalibrateDialog />);
  registerDialog('welcome', () => <WelcomeDialog />);
  registerDialog('tips', () => <TipsDialog />);
  registerDialog('midi', (d) => <MidiDialog fileName={d.fileName} data={d.data} />);
  // For the end-to-end tests and for curious users in the console.
  (window as unknown as { __flamekeys: unknown }).__flamekeys = { store, actions, preview: previewDebug, debug, tips, sound: soundState, addState: addStateFrom, synth: synthChaos, timeline: timelineProbe };
  if (!fresh) startAutosave();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Crash><App /></Crash>
    </StrictMode>,
  );
  // First run: the example is already moving.
  if (!restored && !fresh) actions.play(true);
}

void boot();
