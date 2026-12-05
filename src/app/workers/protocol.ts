import type { EfficiencySample, LibraryInfo, Problem } from '../../core/checks';
import type { ExportReport } from '../../core/export';
import type { Project } from '../../core/project';
import type { CurveInfo } from '../store';

/** What a worker needs to know about the transform library (functions do not cross to a worker). */
export interface LibrarySummary {
  connected: boolean;
  names: string[];
  user: Record<string, string>;
  divides: string[];
}

export function libraryInfo(s: LibrarySummary | null): LibraryInfo | null {
  if (!s) return null;
  const names = new Set(s.names);
  const divides = new Set(s.divides);
  return {
    connected: s.connected,
    has: (n) => names.has(n),
    isUser: (n) => n in s.user,
    userFile: (n) => s.user[n],
    dividesByWeight: (n) => divides.has(n),
  };
}

export type Request =
  | { id: number; type: 'analyze'; project: Project; library: LibrarySummary | null; efficiency: EfficiencySample[] | null }
  | { id: number; type: 'export'; project: Project; library: LibrarySummary | null; efficiency: EfficiencySample[] | null; force: boolean };

export interface AnalyzeReply {
  id: number;
  type: 'analyze';
  problems: Problem[];
  totalCost: number;
  frames: number;
  relaxed: { path: string; factor: number }[];
  costList: { path: string; cost: number; knots: number }[];
  curves: Record<string, CurveInfo>;
}

export interface ExportReply {
  id: number;
  type: 'export';
  ok: boolean;
  text?: string;
  report?: ExportReport;
  reportText?: string;
  problems: Problem[];
  blockedBy: Problem[];
}

export type Reply = AnalyzeReply | ExportReply | { id: number; type: 'error'; message: string };
