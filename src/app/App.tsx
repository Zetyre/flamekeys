/** The window: top bar, parameter tree, viewport, inspector, timeline; shortcuts and file drops. */
import { useEffect, useState } from 'react';
import { addMarker, copySelected, deleteSelected, duplicateSelected, exportChaos, frameAll, frameSelection, keyAtPlayhead, lengthOf, nudgeSelected, openDialog, openFile, pasteAtPlayhead, play, redo, saveProject, selectAllKeys, setPlayhead, stepFrames, toggleLoop, undo } from './actions';
import { Coach } from './components/Coach';
import { Splitter } from './components/controls';
import { Dialogs } from './components/Dialogs';
import { Inspector } from './components/Inspector';
import { IdleMotions, Motions } from './components/Motions';
import { Timeline } from './components/Timeline';
import { TopBar } from './components/TopBar';
import { Tree } from './components/Tree';
import { Viewport } from './components/Viewport';
import { store, useStore } from './store';

function isTyping(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null;
  if (!e || !e.tagName) return false;
  return e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable;
}

function onKey(e: KeyboardEvent): void {
  const { ui } = store.get();
  if (ui.dialog || isTyping(e.target)) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let done = true;
  if (ctrl) {
    switch (k) {
      case 'z': if (e.shiftKey) redo(); else undo(); break;
      case 'y': redo(); break;
      case 'c': copySelected(); break;
      case 'v': pasteAtPlayhead(); break;
      case 'd': duplicateSelected(); break;
      case 'a': selectAllKeys(); break;
      case 's': saveProject(); break;
      case 'o': void openDialog(); break;
      case 'e': void exportChaos(); break;
      default: done = false;
    }
  } else {
    switch (k) {
      case ' ': play(); break;
      case 'k': keyAtPlayhead(); break;
      case ',': stepFrames(e.shiftKey ? -10 : -1); break;
      case '<': stepFrames(-10); break;
      case '.': stepFrames(e.shiftKey ? 10 : 1); break;
      case '>': stepFrames(10); break;
      case 'Home': setPlayhead(0); break;
      case 'End': setPlayhead(lengthOf()); break;
      case 'ArrowLeft': nudgeSelected(e.shiftKey ? -10 : -1); break;
      case 'ArrowRight': nudgeSelected(e.shiftKey ? 10 : 1); break;
      case 'Delete': case 'Backspace': deleteSelected(); break;
      case 'g': store.ui({ mode: ui.mode === 'dope' ? 'graph' : 'dope' }); break;
      case 'f': if (e.shiftKey) frameAll(); else frameSelection(); if (ui.mode === 'graph') store.ui({ graph: { ...ui.graph, auto: true } }); break;
      case 'l': toggleLoop(); break;
      case 'm': addMarker(); break;
      case '?': store.ui({ dialog: { type: 'help' } }); break;
      case 'Escape': store.ui({ selectedKeys: new Set(), selectedChannels: [] }); break;
      default: done = false;
    }
  }
  if (done) e.preventDefault();
}

function Toast() {
  const toast = useStore((s) => s.ui.toast);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => { if (store.get().ui.toast === toast) store.ui({ toast: null }); }, 2600);
    return () => clearTimeout(id);
  }, [toast]);
  return <div aria-live="polite" role="status">{toast ? <div className="toast" data-testid="toast">{toast.text}</div> : null}</div>;
}

export function App() {
  const { sizes, dialog } = useStore((s) => ({ sizes: s.ui.sizes, dialog: s.ui.dialog }));
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setDropping(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDropping(false); };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setDropping(false);
      const f = e.dataTransfer?.files[0];
      if (f) void dropHandler(f, e.dataTransfer!.files);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, []);

  const resize = (k: 'left' | 'right' | 'bottom', d: number) => {
    const s = store.get().ui.sizes;
    const lim = k === 'bottom' ? [120, Math.max(160, window.innerHeight - 220)] : [200, 520];
    store.ui({ sizes: { ...s, [k]: Math.min(lim[1], Math.max(lim[0], s[k] + d)) } });
  };

  return (
    <div className="app">
      <TopBar />
      <aside className="panel panel-left" style={{ width: sizes.left }} aria-label="Parameters">
        <Tree />
        <Splitter dir="v" label="Resize the parameter list" onDrag={(d) => resize('left', d)} value={sizes.left} />
      </aside>
      <Viewport />
      <aside className="panel panel-right" style={{ width: sizes.right }} aria-label="Inspector">
        <Splitter dir="v" label="Resize the inspector" onDrag={(d) => resize('right', -d)} value={sizes.right} />
        <Inspector trackExtra={(channels) => <Motions channels={channels} />} idleExtra={<IdleMotions />} />
      </aside>
      <section className="panel panel-bottom" style={{ height: sizes.bottom }} aria-label="Timeline">
        <Splitter dir="h" label="Resize the timeline" onDrag={(d) => resize('bottom', -d)} value={sizes.bottom} />
        <Timeline />
      </section>
      <Dialogs dialog={dialog} />
      <Toast />
      <Coach />
      {dropping ? <div className="drop">Drop a .chaos or .flamekeys file to open it, or music or a MIDI file to add it</div> : null}
    </div>
  );
}

/** What a dropped file does. Later modules (audio, MIDI) extend it. */
type DropHandler = (first: File, all: FileList) => Promise<void> | void;
let dropHandler: DropHandler = (f) => openFile(f);
export function setDropHandler(f: (fallback: DropHandler) => DropHandler): void { dropHandler = f(dropHandler); }
