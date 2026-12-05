/** The parameter tree as rows, shared by the left panel and the timeline. */
import { Flame, Param, channelsOf } from '../core/chaos';
import { Project } from '../core/project';
import { Track } from '../core/tracks';

export interface Row {
  kind: 'group' | 'channel';
  /** Group key ("Iterator 1/Pre affine") or channel. */
  id: string;
  depth: number;
  label: string;
  param?: Param;
  comp?: number;
  /** For a group: every channel below it. */
  channels: string[];
}

interface Node {
  key: string;
  label: string;
  depth: number;
  groups: Map<string, Node>;
  order: (Node | Row)[];
  channels: string[];
}

const trees = new WeakMap<Flame, Node>();

function build(flame: Flame): Node {
  const hit = trees.get(flame);
  if (hit) return hit;
  const root: Node = { key: '', label: '', depth: -1, groups: new Map(), order: [], channels: [] };
  for (const p of flame.params) {
    let node = root;
    const chans = channelsOf(p);
    root.channels.push(...chans);
    for (const g of p.group) {
      let next = node.groups.get(g);
      if (!next) {
        next = { key: node.key ? `${node.key}/${g}` : g, label: g, depth: node.depth + 1, groups: new Map(), order: [], channels: [] };
        node.groups.set(g, next);
        node.order.push(next);
      }
      node = next;
      node.channels.push(...chans);
    }
    chans.forEach((ch, comp) => {
      node.order.push({ kind: 'channel', id: ch, depth: node.depth + 1, label: p.kind === 'vec2' ? `${p.label} ${comp ? 'Y' : 'X'}` : p.label, param: p, comp, channels: [ch] });
    });
  }
  trees.set(flame, root);
  return root;
}

const isNode = (x: Node | Row): x is Node => 'groups' in x;

/** Rows in display order. `keep` filters channels; groups without kept channels disappear. */
export function flatten(flame: Flame, collapsed: Set<string>, keep?: (channel: string, param: Param) => boolean, prefix = ''): Row[] {
  const out: Row[] = [];
  const walk = (node: Node) => {
    for (const item of node.order) {
      if (isNode(item)) {
        const chans = keep ? item.channels.filter((c) => keepCh(c)) : item.channels;
        if (!chans.length) continue;
        out.push({ kind: 'group', id: item.key, depth: item.depth, label: item.label, channels: chans });
        if (!collapsed.has(prefix + item.key)) walk(item);
      } else if (!keep || keep(item.id, item.param!)) out.push(item);
    }
  };
  const paramOf = new Map<string, Param>();
  if (keep) for (const p of flame.params) for (const c of channelsOf(p)) paramOf.set(c, p);
  const keepCh = (c: string) => keep!(c, paramOf.get(c)!);
  walk(build(flame));
  return out;
}

export function trackMap(project: Project): Map<string, Track> {
  const m = new Map<string, Track>();
  for (const t of project.tracks) if (!t.missing && !m.has(t.channel)) m.set(t.channel, t);
  return m;
}

export function isAnimatedTrack(t: Track | undefined): boolean {
  return !!t && (!!t.native || t.keys.length > 0 || t.modifiers.some((m) => m.on));
}

/** A short name for a channel: "Iterator 2 > Pre affine > Offset X". */
export function channelTitle(flame: Flame, channel: string, parts = 3): string {
  for (const p of flame.params) {
    const chans = channelsOf(p);
    const i = chans.indexOf(channel);
    if (i < 0) continue;
    const label = p.kind === 'vec2' ? `${p.label} ${i ? 'Y' : 'X'}` : p.label;
    return [...p.group, label].slice(-parts).join(' › ');
  }
  return channel;
}

/** Track colours for the graph and the row markers: eight muted hues, assigned by channel. */
export const TRACK_COLOURS = ['#f2a65a', '#6fb3d9', '#8fcf8a', '#e07a8b', '#c9b458', '#a48fe0', '#5cc8b8', '#d98fc4'];
export function colourOf(channel: string): string {
  let h = 0;
  for (let i = 0; i < channel.length; i++) h = (Math.imul(h, 31) + channel.charCodeAt(i)) | 0;
  return TRACK_COLOURS[Math.abs(h) % TRACK_COLOURS.length];
}
