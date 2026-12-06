/** The three first-run coach marks (spec 3): scrub, change a value, export. One at a time, no modal tour. */
import { useLayoutEffect, useState } from 'react';
import { store, useStore } from '../store';

interface Mark { anchor: string; side: 'left' | 'up'; text: React.ReactNode }

const MARKS: Record<number, Mark> = {
  1: { anchor: '[data-testid="timeline"]', side: 'up', text: <><b>Drag in the ruler</b> to move through time. The picture follows.</> },
  2: { anchor: '.panel-left .num', side: 'left', text: <><b>Drag any number.</b> A key appears at the playhead and the motion changes.</> },
  3: { anchor: '[data-testid="export"]', side: 'up', text: <><b>Export</b> writes the .chaos file. Open it in Chaotica and render the animation.</> },
};

export function Coach() {
  const { coach, dialog } = useStore((s) => ({ coach: s.ui.coach, dialog: !!s.ui.dialog }));
  const mark = MARKS[coach];
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  useLayoutEffect(() => {
    if (!mark) { setPos(null); return; }
    const place = () => {
      const el = document.querySelector(mark.anchor);
      if (!el) { setPos(null); return; }
      const r = el.getBoundingClientRect();
      // The first mark hangs under the ruler, in the timeline itself.
      if (coach === 1) setPos({ left: r.left + Math.round(r.width * 0.5), top: r.top + 34 });
      else if (mark.side === 'left') setPos({ left: r.right + 14, top: r.top - 8 });
      else setPos({ left: Math.max(8, r.left - 14), top: r.bottom + 10 });
    };
    place();
    // The panels can be resized under the mark.
    const id = window.setInterval(place, 500);
    window.addEventListener('resize', place);
    return () => { window.clearInterval(id); window.removeEventListener('resize', place); };
  }, [mark, coach]);
  if (!mark || !pos || dialog) return null;
  return (
    <div className={`coach ${mark.side}`} role="status" data-testid="coach" style={{ position: 'fixed', ...pos }}>
      {mark.text}
      <button type="button" onClick={() => store.ui({ coach: 0 })}>Skip the tips ({coach} of 3)</button>
    </div>
  );
}
