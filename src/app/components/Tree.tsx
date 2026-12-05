/** Left panel: every parameter of the flame, with a number that drags, a key diamond and a mute toggle. */
import { useMemo, useRef } from 'react';
import type { Param } from '../../core/chaos';
import { hasKeyAt } from '../../core/edit';
import { channelValue, makeCtx } from '../../core/eval';
import { changeValue, clearAnimation, keyAtPlayhead, keyWindow, selectChannels, setMuted, toggleCollapsed } from '../actions';
import { metaText, paramMeta } from '../library';
import { Row, flatten, isAnimatedTrack, trackMap } from '../rows';
import { store, useStore } from '../store';
import { IconButton, NumberField, VirtualList } from './controls';
import { Icon } from './icons';

const ROW = 22;

export function unitOf(p: Param): string | undefined {
  return p.role === 'angle' || p.role === 'rotate' ? '°' : undefined;
}
export function stepOf(p: Param): number | undefined {
  return p.role === 'angle' || p.role === 'rotate' ? 0.5 : p.role === 'palette' || p.role === 'opacity' || p.role === 'blend' ? 0.002 : undefined;
}

export function Tree() {
  const { project, playhead, selected, collapsed, search, animatedOnly } = useStore((s) => ({
    library: s.libraryVersion,
    project: s.project, playhead: s.ui.playhead, selected: s.ui.selectedChannels, collapsed: s.ui.collapsed, search: s.ui.search, animatedOnly: s.ui.animatedOnly,
  }));
  const ctx = makeCtx(project);
  const tracks = useMemo(() => trackMap(project), [project]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const words = q ? q.split(/\s+/) : [];
    const keep = words.length || animatedOnly
      ? (ch: string, p: Param) => {
        if (animatedOnly && !isAnimatedTrack(tracks.get(ch))) return false;
        if (!words.length) return true;
        const hay = `${p.group.join(' ')} ${p.label} ${p.path}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      }
      : undefined;
    return flatten(ctx.flame, words.length ? new Set() : collapsed, keep);
  }, [ctx.flame, collapsed, search, animatedOnly, tracks]);
  const lastClicked = useRef<string | null>(null);
  const sel = useMemo(() => new Set(selected), [selected]);
  const win = keyWindow();

  const clickRow = (row: Row, e: React.MouseEvent) => {
    if (row.kind === 'group') return;
    if (e.shiftKey && lastClicked.current) {
      const chans = rows.filter((r) => r.kind === 'channel').map((r) => r.id);
      const a = chans.indexOf(lastClicked.current);
      const b = chans.indexOf(row.id);
      if (a >= 0 && b >= 0) { selectChannels(chans.slice(Math.min(a, b), Math.max(a, b) + 1), 'add'); return; }
    }
    lastClicked.current = row.id;
    selectChannels([row.id], e.ctrlKey || e.metaKey ? 'toggle' : 'set');
    if (!(e.ctrlKey || e.metaKey)) store.ui({ selectedKeys: new Set() });
  };

  const renderRow = (row: Row, _i: number, top: number) => {
    const pad = 6 + row.depth * 12;
    if (row.kind === 'group') {
      const open = !collapsed.has(row.id) || !!search.trim();
      const animated = row.channels.filter((c) => isAnimatedTrack(tracks.get(c))).length;
      return (
        <div key={`g:${row.id}`} className={`trow trow-group depth${row.depth}`} style={{ top, paddingLeft: pad }} role="treeitem" aria-expanded={open} aria-level={row.depth + 1}
          onClick={() => toggleCollapsed(row.id)}>
          <button type="button" className={`twist${open ? ' open' : ''}`} aria-label={open ? `Collapse ${row.label}` : `Expand ${row.label}`}><Icon name="chevron" /></button>
          <span className="trow-label">{row.label}</span>
          {animated ? (
            <button type="button" className="rowbtn" title={`Clear animation in ${row.label}`} aria-label={`Clear animation in ${row.label}`}
              onClick={(e) => { e.stopPropagation(); clearAnimation(row.channels); }}><Icon name="trash" /></button>
          ) : null}
          {animated ? <span className="count" title={`${animated} animated`}>{animated}</span> : null}
        </div>
      );
    }
    const p = row.param!;
    const track = tracks.get(row.id);
    const animated = isAnimatedTrack(track);
    const here = animated && hasKeyAt(track, playhead, win);
    const value = channelValue(ctx, row.id, playhead);
    return (
      <div key={row.id} className={`trow${sel.has(row.id) ? ' sel' : ''}`} style={{ top, paddingLeft: pad + 14 }} role="treeitem" aria-selected={sel.has(row.id)} aria-level={row.depth + 1}
        data-channel={row.id} onClick={(e) => clickRow(row, e)}>
        <span className="trow-label" title={metaText(paramMeta(p)) ?? p.path}>{row.label}</span>
        {!p.animatable ? <span className="rowbtn on" style={{ color: 'var(--fg-3)' }} title={p.readOnlyReason ?? 'Chaotica cannot animate this value.'}><Icon name="lock" /></span> : null}
        {track ? (
          <button type="button" className={`rowbtn${track.muted ? ' on' : ''}`} aria-pressed={!!track.muted} aria-label={track.muted ? `Unmute ${row.label}` : `Mute ${row.label}`} title={track.muted ? 'Muted: the track is ignored by the preview and the export' : 'Mute track'}
            onClick={(e) => { e.stopPropagation(); setMuted(row.id, !track.muted); }}><Icon name={track.muted ? 'eyeOff' : 'eye'} /></button>
        ) : null}
        <span onClick={(e) => e.stopPropagation()} style={{ display: 'contents' }}>
          <NumberField
            value={value} label={`${p.group.join(', ')}, ${row.label}`} unit={unitOf(p)} step={stepOf(p)} readOnly={!p.animatable} title={!p.animatable ? p.readOnlyReason : undefined}
            testId={`num:${row.id}`}
            onStart={() => { store.beginGesture(`Change ${row.label}`); if (!sel.has(row.id)) selectChannels([row.id]); }}
            onChange={(v) => changeValue(row.id, v, `Change ${row.label}`)}
            onEnd={() => store.endGesture()}
          />
        </span>
        {p.animatable ? (
          <button type="button" className={`keydot${here ? ' here' : animated ? (track?.native ? ' native' : ' animated') : ''}`} data-testid={`key:${row.id}`}
            aria-label={here ? `Remove key on ${row.label}` : `Set key on ${row.label}`} title={here ? 'Key at the playhead: click to remove' : animated ? (track?.native ? 'Curve from the file: click to key here' : 'Animated: click to key here') : 'Set a key here (K)'}
            onClick={(e) => { e.stopPropagation(); keyAtPlayhead([row.id]); }}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 0.8 9.2 5 5 9.2 0.8 5z" fill={here ? 'currentColor' : animated ? 'currentColor' : 'none'} fillOpacity={here ? 1 : 0.55} stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
        ) : <span className="keydot" aria-hidden="true" />}
      </div>
    );
  };

  return (
    <>
      <div className="tree-tools">
        <label className="search">
          <Icon name="search" />
          <span className="sr-only">Search parameters</span>
          <input className="field" type="search" placeholder="Search parameters" value={search} data-testid="tree-search"
            onChange={(e) => store.ui({ search: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') store.ui({ search: '' }); }} />
        </label>
        <IconButton icon="key" label="Animated only" title="Show animated parameters only" on={animatedOnly} onClick={() => store.ui({ animatedOnly: !animatedOnly })} />
      </div>
      {rows.length ? (
        <VirtualList items={rows} rowHeight={ROW} render={renderRow} label="Parameters" />
      ) : (
        <div className="empty" role="status">
          <h3>{animatedOnly && !search.trim() ? 'Nothing is animated yet' : 'No parameter matches'}</h3>
          <p>{animatedOnly && !search.trim() ? 'Turn the filter off, drag any number, and a key appears at the playhead.' : 'Try a shorter search, or clear it with Escape.'}</p>
        </div>
      )}
    </>
  );
}
