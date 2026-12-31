/** The controls Flamekeys is built from. Nothing here comes from a component library. */
import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, IconName } from './icons';

export function fmtNum(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-4 || a >= 1e7)) return v.toExponential(2);
  const d = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 10 ? 3 : digits;
  let s = v.toFixed(Math.min(d, digits));
  if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

export interface NumberFieldProps {
  value: number;
  /** Called with every new value; `live` while a drag is going on. */
  onChange: (v: number, live: boolean) => void;
  onStart?: () => void;
  onEnd?: () => void;
  /** Change per pixel of drag; by default it follows the size of the value. */
  step?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  unit?: string;
  digits?: number;
  readOnly?: boolean;
  label: string;
  title?: string;
  mixed?: boolean;
  testId?: string;
}

/** A number that drags: horizontal drag scrubs (Shift fine, Ctrl coarse), click or Enter types, arrows step. */
export function NumberField(p: NumberFieldProps) {
  const [editing, setEditing] = useState(false);
  const [scrub, setScrub] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; v: number; moved: boolean; id: number } | null>(null);
  const clamp = (v: number) => {
    if (p.integer) v = Math.round(v);
    if (p.min !== undefined && v < p.min) v = p.min;
    if (p.max !== undefined && v > p.max) v = p.max;
    return v;
  };
  const stepOf = (v: number) => p.step ?? (p.integer ? 0.1 : Math.max(Math.abs(v), 0.05) * 0.006);

  const commitText = () => {
    setEditing(false);
    const v = Number(text.replace(',', '.'));
    if (text.trim() === '' || !Number.isFinite(v) || clamp(v) === p.value) return;
    p.onStart?.();
    p.onChange(clamp(v), false);
    p.onEnd?.();
  };

  if (editing) {
    return (
      <div className="num scrub">
        <input
          autoFocus aria-label={p.label} value={text} data-testid={p.testId}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commitText}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commitText();
            else if (e.key === 'Escape') { setEditing(false); ref.current?.focus(); }
          }}
        />
      </div>
    );
  }
  const startEdit = () => { if (!p.readOnly) { setText(p.mixed ? '' : String(Number(p.value.toPrecision(10)))); setEditing(true); } };
  return (
    <div
      ref={ref} role="spinbutton" tabIndex={0} aria-label={p.label} aria-valuenow={p.value} aria-readonly={p.readOnly} title={p.title} data-testid={p.testId}
      className={`num${scrub ? ' scrub' : ''}${p.readOnly ? ' readonly' : ''}`}
      onPointerDown={(e) => {
        if (p.readOnly || e.button !== 0) return;
        drag.current = { x: e.clientX, v: p.value, moved: false, id: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved) {
          if (Math.abs(dx) < 3) return;
          d.moved = true;
          setScrub(true);
          p.onStart?.();
        }
        const k = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 10 : 1;
        p.onChange(clamp(d.v + dx * stepOf(d.v) * k), true);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        e.currentTarget.releasePointerCapture(d.id);
        if (d.moved) { setScrub(false); p.onEnd?.(); } else startEdit();
      }}
      onPointerCancel={() => { if (drag.current?.moved) { setScrub(false); p.onEnd?.(); } drag.current = null; }}
      onKeyDown={(e) => {
        if (p.readOnly) return;
        if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startEdit(); return; }
        const dir = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
        if (!dir) { if (/^[-0-9.]$/.test(e.key) && !e.ctrlKey && !e.metaKey) { setText(e.key); setEditing(true); e.preventDefault(); e.stopPropagation(); } return; }
        e.preventDefault();
        e.stopPropagation();
        const k = e.shiftKey ? 1 : e.ctrlKey ? 100 : 10;
        p.onStart?.();
        p.onChange(clamp(p.integer ? p.value + dir : p.value + dir * stepOf(p.value) * k), false);
        p.onEnd?.();
      }}
    >
      {p.mixed ? '—' : fmtNum(p.value, p.digits)}
      {p.unit && !p.mixed ? <span className="unit">{p.unit}</span> : null}
    </div>
  );
}

export function IconButton(p: { icon: IconName; label: string; onClick?: (e: React.MouseEvent) => void; on?: boolean; disabled?: boolean; small?: boolean; title?: string; testId?: string; className?: string }) {
  return (
    <button
      type="button" className={`btn btn-icon${p.small ? ' btn-sm' : ''}${p.on ? ' on' : ''}${p.className ? ` ${p.className}` : ''}`} aria-label={p.label} aria-pressed={p.on}
      title={p.title ?? p.label} disabled={p.disabled} onClick={p.onClick} data-testid={p.testId}
    >
      <Icon name={p.icon} size={p.small ? 13 : 16} />
    </button>
  );
}

export function Button(p: { children: ReactNode; onClick?: () => void; icon?: IconName; kind?: 'plain' | 'line' | 'primary'; disabled?: boolean; title?: string; on?: boolean; small?: boolean; testId?: string }) {
  return (
    <button
      type="button" className={`btn${p.kind === 'line' ? ' btn-line' : p.kind === 'primary' ? ' btn-primary' : ''}${p.on ? ' on' : ''}${p.small ? ' btn-sm' : ''}`}
      disabled={p.disabled} title={p.title} onClick={p.onClick} aria-pressed={p.on} data-testid={p.testId}
    >
      {p.icon ? <Icon name={p.icon} /> : null}
      {p.children}
    </button>
  );
}

export function Select<T extends string>(p: { value: T; options: readonly (T | { value: T; label: string })[]; onChange: (v: T) => void; label: string; testId?: string }) {
  return (
    <select className="field" aria-label={p.label} value={p.value} data-testid={p.testId} onChange={(e) => p.onChange(e.target.value as T)}>
      {p.options.map((o) => {
        const v = typeof o === 'string' ? o : o.value;
        return <option key={v} value={v}>{typeof o === 'string' ? o : o.label}</option>;
      })}
    </select>
  );
}

export function Check(p: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; title?: string }) {
  return (
    <label className="check" title={p.title}>
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} />
      <span>{p.children}</span>
    </label>
  );
}

export function Seg<T extends string>(p: { value: T; options: readonly { value: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={p.label}>
      {p.options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === p.value} title={o.title} className={o.value === p.value ? 'on' : ''} onClick={() => p.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Prop(p: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="prop" title={p.title}>
      <span className="label">{p.label}</span>
      {p.children}
    </div>
  );
}

/** A modal dialog: focus goes in, Tab stays in, Escape closes, focus returns. */
export function Dialog(p: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; testId?: string; light?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? []).filter((x) => !x.hasAttribute('disabled'));
    (focusables().find((x) => x.dataset.autofocus !== undefined) ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); p.onClose(); return; }
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    el?.addEventListener('keydown', onKey);
    return () => { el?.removeEventListener('keydown', onKey); prev?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`scrim${p.light ? ' light' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      {/* Focusable, so a click in it keeps the focus inside: Safari does not focus the checkbox or button clicked. */}
      <div ref={ref} tabIndex={-1} className={`dialog${p.wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={p.title} data-testid={p.testId} onKeyDown={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <h2>{p.title}</h2>
          <IconButton icon="close" label="Close" onClick={p.onClose} />
        </div>
        <div className="dialog-body">{p.children}</div>
        {p.footer ? <div className="dialog-foot">{p.footer}</div> : null}
      </div>
    </div>
  );
}

/** A popover anchored under a button; closes on outside click or Escape. */
export function Popover(p: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode; className?: string; align?: 'left' | 'right'; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!p.anchor || !ref.current) return;
    const a = p.anchor.getBoundingClientRect();
    const w = ref.current.offsetWidth;
    const h = ref.current.offsetHeight;
    let left = p.align === 'right' ? a.right - w : a.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = a.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, a.top - h - 4);
    setPos({ left, top });
  }, [p.anchor, p.align]);
  useEffect(() => {
    // A tip may point into the popover: its buttons do not count as a click outside.
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !p.anchor?.contains(e.target as Node) && !(e.target as Element).closest?.('.coach')) p.onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); p.onClose(); p.anchor?.focus(); } };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); };
  }, [p]);
  return (
    <div ref={ref} role="dialog" aria-label={p.label} className={`popover${p.className ? ` ${p.className}` : ''}`} style={{ position: 'fixed', left: pos?.left ?? -9999, top: pos?.top ?? -9999 }} onKeyDown={(e) => e.stopPropagation()}>
      {p.children}
    </div>
  );
}

/** A fixed-row-height list that only renders what is in view. */
export function VirtualList<T>(p: { items: T[]; rowHeight: number; render: (item: T, index: number, top: number) => ReactNode; className?: string; scrollRef?: React.RefObject<HTMLDivElement | null>; onScroll?: (top: number) => void; label: string }) {
  const own = useRef<HTMLDivElement>(null);
  const ref = p.scrollRef ?? own;
  const [range, setRange] = useState({ top: 0, height: 600 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setRange({ top: el.scrollTop, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  const first = Math.max(0, Math.floor(range.top / p.rowHeight) - 4);
  const last = Math.min(p.items.length, Math.ceil((range.top + range.height) / p.rowHeight) + 4);
  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) rows.push(p.render(p.items[i], i, i * p.rowHeight));
  return (
    <div ref={ref as React.RefObject<HTMLDivElement>} className={`vlist${p.className ? ` ${p.className}` : ''}`} role="tree" aria-label={p.label}
      onScroll={(e) => { const t = e.currentTarget.scrollTop; setRange((r) => ({ ...r, top: t })); p.onScroll?.(t); }}>
      <div className="vlist-inner" style={{ height: p.items.length * p.rowHeight }}>{rows}</div>
    </div>
  );
}

/** Drag handle between panels. */
export function Splitter(p: { dir: 'v' | 'h'; onDrag: (delta: number) => void; label: string; value: number }) {
  const start = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={`splitter splitter-${p.dir}${dragging ? ' dragging' : ''}`} role="separator" aria-label={p.label} aria-orientation={p.dir === 'v' ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(p.value)} aria-valuetext={`${Math.round(p.value)} pixels`} tabIndex={0}
      onPointerDown={(e) => { start.current = p.dir === 'v' ? e.clientX : e.clientY; setDragging(true); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (start.current === null) return; const now = p.dir === 'v' ? e.clientX : e.clientY; p.onDrag(now - start.current); start.current = now; }}
      onPointerUp={() => { start.current = null; setDragging(false); }}
      onKeyDown={(e) => {
        const d = (p.dir === 'v' ? (e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0) : (e.key === 'ArrowUp' ? -16 : e.key === 'ArrowDown' ? 16 : 0));
        if (d) { e.preventDefault(); e.stopPropagation(); p.onDrag(d); }
      }}
    />
  );
}
