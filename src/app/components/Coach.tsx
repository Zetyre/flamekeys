/** The mark on screen: one tip, pointing at the control it is about. Clicks pass through it to what is under it. */
import { useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { chapterOf, endTips, isLastTip, nextChapter, nextTip, useTips } from '../tips';

type Side = 'up' | 'down' | 'left' | 'right';
interface Pos { left: number; top: number; side: Side; arrow: number }

const GAP = 14;

/** Where the mark goes for this control: under a top bar button, beside a panel or a popover, inside the timeline. */
function placeFor(el: Element, w: number, h: number): Pos {
  const r = el.getBoundingClientRect();
  const clampX = (x: number) => Math.max(8, Math.min(x, window.innerWidth - w - 8));
  const clampY = (y: number) => Math.max(8, Math.min(y, window.innerHeight - h - 8));
  // The timeline itself: the mark hangs under the ruler.
  if (el.matches('[data-testid="timeline"]')) return { left: clampX(r.left + Math.round(r.width * 0.5)), top: clampY(r.top + 34), side: 'up', arrow: 24 };
  // In the inspector or in a popover: beside it, at the height of the control, so the panel stays readable.
  const host = el.closest('.popover, .panel-right');
  if (host) {
    const hr = host.getBoundingClientRect();
    const top = clampY(r.top - 8);
    const arrow = Math.max(8, Math.min(h - 18, r.top + r.height / 2 - top - 5));
    if (hr.left - GAP - w >= 8) return { left: hr.left - GAP - w, top, side: 'right', arrow };
    return { left: clampX(hr.right + GAP), top, side: 'left', arrow };
  }
  if (el.closest('.panel-left')) return { left: clampX(r.right + GAP), top: clampY(r.top - 8), side: 'left', arrow: 14 };
  const left = clampX(r.left - GAP);
  const arrow = Math.max(8, Math.min(w - 18, r.left + r.width / 2 - left - 5));
  if (el.closest('.topbar')) return { left, top: r.bottom + 10, side: 'up', arrow };
  return { left, top: Math.max(8, r.top - 10 - h), side: 'down', arrow };
}

export function Coach() {
  const tips = useTips();
  const dialog = useStore((s) => !!s.ui.dialog);
  const a = tips.active;
  const chapter = a ? chapterOf(a.chapter) : undefined;
  const mark = a ? chapter?.marks[a.step] : undefined;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  useLayoutEffect(() => {
    if (!mark || dialog) { setPos(null); return; }
    const place = () => {
      const box = ref.current;
      let el: Element | null = null;
      for (const sel of mark.anchors) { el = document.querySelector(sel); if (el) break; }
      if (!box || !el) { setPos(null); return; }
      const p = placeFor(el, box.offsetWidth, box.offsetHeight);
      setPos((old) => (old && old.left === p.left && old.top === p.top && old.side === p.side && old.arrow === p.arrow ? old : p));
    };
    place();
    // Panels are resized and popovers open and close under the mark.
    const timer = window.setInterval(place, 250);
    window.addEventListener('resize', place);
    return () => { window.clearInterval(timer); window.removeEventListener('resize', place); };
  }, [mark, dialog]);
  // Never over a dialog.
  if (!a || !chapter || !mark || dialog) return null;
  const last = isLastTip();
  const style = { position: 'fixed', left: pos?.left ?? -9999, top: pos?.top ?? -9999, '--arrow': `${pos?.arrow ?? 24}px` } as React.CSSProperties;
  return (
    <div ref={ref} className={`coach ${pos?.side ?? 'up'}${mark.under ? ' under' : ''}`} role="status" data-testid="coach" data-chapter={chapter.id} data-step={a.step + 1} style={style}>
      <b>{mark.b}</b> {mark.text}
      <div className="coach-foot">
        <button type="button" className="next" data-testid="coach-next" onClick={nextTip}>{last ? 'Done' : 'Next'}</button>
        {a.tour && !last ? <button type="button" data-testid="coach-skip" onClick={nextChapter}>Skip chapter</button> : null}
        {last ? null : <button type="button" data-testid="coach-stop" onClick={endTips}>Stop</button>}
        <span className="coach-count">{chapter.title} · {a.step + 1} of {chapter.marks.length}</span>
      </div>
    </div>
  );
}
