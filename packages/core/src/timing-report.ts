/**
 * Timing reports, the view's half (the owner's correction loop, 2026-11-24):
 * while a song plays he presses "this line came EARLY" or "LATE"; the host
 * asks the view what was on screen at that moment (timingSnapshot), sends the
 * report itself, and tells the view when sending failed. The view's only
 * visible part is a brief chip in the box corner.
 *
 * Events arrive over the host bridge as `unknown` and are validated here.
 */

/**
 * What the screen showed at a key press (the view computes it: view-logic.ts
 * timingSnapshot): the raw track position, and the line and word drawn there.
 */
export interface TimingSnapshot {
  position_ms: number;
  line_index: number | null;
  word_index: number | null;
}

export type TimingReportKind = 'early' | 'late';

export type TimingReportEvent =
  /** Capture the moment for press `id` (the host stamped the press itself). */
  | { phase: 'capture'; id: number; kind: TimingReportKind }
  /** The send for press `id` finished; `ok: false` shows the failure chip. */
  | { phase: 'result'; id: number; kind: TimingReportKind; ok: boolean };

export function parseTimingReportEvent(raw: unknown): TimingReportEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = r['id'];
  const kind = r['kind'];
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) return null;
  if (kind !== 'early' && kind !== 'late') return null;
  if (r['phase'] === 'capture') return { phase: 'capture', id, kind };
  if (r['phase'] === 'result' && typeof r['ok'] === 'boolean') return { phase: 'result', id, kind, ok: r['ok'] };
  return null;
}

/** How long the chip stays (it fades over the last part of it, CSS). */
export const REPORT_CHIP_MS = 1100;

/** The chip's text: the press as the user meant it, or that it did not go out. */
export function reportChipText(kind: TimingReportKind, failed: boolean): string {
  if (failed) return kind === 'early' ? '◀ early ✕' : 'late ▶ ✕';
  return kind === 'early' ? '◀ early' : 'late ▶';
}

/**
 * The view's answer for press `id`, as the flat fields the host's coerced
 * diagnostics channel carries (reason `timing_report`): a missing line or word
 * is left out (the channel carries numbers and short words, never null), and
 * a press with nothing playing is `refused`. The host reads it back with its
 * own parser; a test runs this through both.
 */
export function timingCaptureFields(
  id: number,
  kind: TimingReportKind,
  snap: TimingSnapshot | null,
): Record<string, number | string> {
  if (snap === null) return { id, kind, refused: 'idle' };
  return {
    id,
    kind,
    position_ms: snap.position_ms,
    ...(snap.line_index !== null ? { line_index: snap.line_index } : {}),
    ...(snap.word_index !== null ? { word_index: snap.word_index } : {}),
  };
}
