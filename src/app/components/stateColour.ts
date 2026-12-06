import type { Project } from '../../core/project';
import { BASE_STATE } from '../../core/states';

/** A colour per state (the first flame's is the accent), the same in the Morph panel and on the timeline. */
const STATE_COLOURS = ['#ff9a3d', '#6fb0d6', '#9fd67a', '#d68ad0', '#e6d36a', '#7ad6c4'];
export function stateColour(p: Project, id: string): string {
  const i = id === BASE_STATE ? 0 : p.states.findIndex((s) => s.id === id) + 1;
  return STATE_COLOURS[Math.max(0, i) % STATE_COLOURS.length];
}
