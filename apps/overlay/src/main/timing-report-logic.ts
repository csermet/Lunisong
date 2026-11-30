/**
 * Timing reports, the main process's pure half (the owner's correction loop,
 * 2026-11-24). While a song plays the user presses "this line came EARLY" or
 * "LATE"; the view says what was on screen (view-logic timingSnapshot), main
 * adds who, what document and which client, and posts one small report to the
 * Lunisong server (`POST /v1/reports/timing`), which an operator later turns into
 * per-song patches. Nothing here touches the screen or the network.
 */
import type { TimingReportKind } from '@lunisong/core/timing-report';

export type { TimingReportKind };

/** The request body, exactly the contract's shape. */
export interface TimingReportBody {
  source: { type: string; id: string };
  kind: TimingReportKind;
  /** The TRACK position at the press: the document's clock, no lead, no user offset. */
  position_ms: number;
  line_index: number | null;
  word_index: number | null;
  document: {
    etag: string | null;
    pipeline_version: string | null;
    sync: 'word' | 'line' | null;
    origin: 'server' | 'lrclib';
  };
  client: { version: string; offset_ms: number; effect_level: string };
  pressed_at: string;
}

/** What the screen was showing, as main knows it from the lyrics it sent. */
export interface DisplayedDocument {
  origin: 'server' | 'lrclib';
  sync: 'word' | 'line' | null;
  etag: string | null;
  pipeline_version: string | null;
}

/**
 * The identity of a `lunisong:lyrics` payload that put lyrics on screen, or null
 * for one that did not (searching, a miss, an error). A server document says
 * its etag (the HTTP validator) and pipeline version; the overlay's own lrclib
 * fallback has neither and is line-synced.
 */
export function displayedDocumentOf(payload: unknown): DisplayedDocument | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (p['found'] !== true) return null;
  const sync = p['sync'] === 'word' || p['sync'] === 'line' ? p['sync'] : null;
  if (p['source'] === 'lunisong-server') {
    return {
      origin: 'server',
      sync,
      etag: typeof p['etag'] === 'string' && p['etag'] ? p['etag'] : null,
      pipeline_version:
        typeof p['pipelineVersion'] === 'string' && p['pipelineVersion'] ? p['pipelineVersion'] : null,
    };
  }
  if (p['source'] === 'lrclib') return { origin: 'lrclib', sync: 'line', etag: null, pipeline_version: null };
  return null;
}

/** The view's answer to a capture, as it crossed the coerced diagnostics channel. */
export type TimingCapture =
  | { id: number; kind: TimingReportKind; refused: true }
  | {
      id: number;
      kind: TimingReportKind;
      refused: false;
      position_ms: number;
      line_index: number | null;
      word_index: number | null;
    };

/** Upper bounds on what the renderer may hand over: a line or word index, a 24 h track, an id. */
export const MAX_INDEX = 100_000;
export const MAX_POSITION_MS = 86_400_000;
export const MAX_PRESS_ID = 2_147_483_647;

const isCount = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
const isIndex = (v: unknown): v is number => isCount(v, MAX_INDEX);

/** The `fields` of a `timing_report` diagnostics event, or null when malformed. */
export function parseTimingCapture(fields: unknown): TimingCapture | null {
  if (typeof fields !== 'object' || fields === null) return null;
  const f = fields as Record<string, unknown>;
  const kind = f['kind'];
  if (!isCount(f['id'], MAX_PRESS_ID) || (kind !== 'early' && kind !== 'late')) return null;
  if (f['refused'] !== undefined) return { id: f['id'], kind, refused: true };
  const position = f['position_ms'];
  if (!isCount(position, MAX_POSITION_MS)) return null;
  return {
    id: f['id'],
    kind,
    refused: false,
    position_ms: position,
    line_index: isIndex(f['line_index']) ? f['line_index'] : null,
    word_index: isIndex(f['word_index']) ? f['word_index'] : null,
  };
}

/** `youtube:abc123` -> {type, id}; null for anything else. */
export function sourceOfKey(key: string | null | undefined): { type: string; id: string } | null {
  if (typeof key !== 'string') return null;
  const at = key.indexOf(':');
  if (at <= 0 || at === key.length - 1) return null;
  return { type: key.slice(0, at), id: key.slice(at + 1) };
}

export interface TimingReportInput {
  trackKey: string;
  capture: Extract<TimingCapture, { refused: false }>;
  document: DisplayedDocument;
  version: string;
  offsetMs: number;
  effectLevel: string;
  pressedAt: Date;
}

/** The body for one press, or null when the track key names no source. */
export function buildTimingReport(input: TimingReportInput): TimingReportBody | null {
  const source = sourceOfKey(input.trackKey);
  if (!source) return null;
  return {
    source,
    kind: input.capture.kind,
    position_ms: input.capture.position_ms,
    line_index: input.capture.line_index,
    word_index: input.capture.word_index,
    document: {
      etag: input.document.etag,
      pipeline_version: input.document.pipeline_version,
      sync: input.document.sync,
      origin: input.document.origin,
    },
    client: {
      version: `lunisong-overlay/${input.version}`,
      offset_ms: Math.round(input.offsetMs),
      effect_level: input.effectLevel,
    },
    pressed_at: input.pressedAt.toISOString(),
  };
}

/**
 * A held key repeats (the OS sends the hotkey again every ~30 ms after its
 * repeat delay, which a user can set up to 1 s): presses of one kind closer
 * than HOLD_GAP_MS to the previous one are the same press, and the window
 * slides with them, so a held key sends ONE report. Independently at most
 * MAX_PER_MINUTE reports leave in any 60 s, well under the server's ~30.
 */
export const HOLD_GAP_MS = 1100;
export const MAX_PER_MINUTE = 10;

export type PressVerdict = 'go' | 'held' | 'capped';

export class PressGate {
  private readonly lastSeen = new Map<TimingReportKind, number>();
  private sent: number[] = [];

  press(kind: TimingReportKind, nowMs: number): PressVerdict {
    const last = this.lastSeen.get(kind);
    this.lastSeen.set(kind, nowMs);
    if (last !== undefined && nowMs - last < HOLD_GAP_MS) return 'held';
    this.sent = this.sent.filter((t) => nowMs - t < 60_000);
    if (this.sent.length >= MAX_PER_MINUTE) return 'capped';
    this.sent.push(nowMs);
    return 'go';
  }
}

/**
 * The tray entry's hint for a shortcut: " (Ctrl+Alt+F9)", " (… is taken by
 * another program)", " (… is not a valid shortcut)", "" for one turned off.
 */
export function reportKeyHint(
  status: { accelerator: string; registered: boolean; problem?: 'taken' | 'invalid' | null },
  platform: string,
): string {
  if (status.accelerator === '') return '';
  const ctrl = platform === 'darwin' ? 'Cmd' : 'Ctrl';
  const shown = status.accelerator.replace(/CommandOrControl|CmdOrCtrl/g, ctrl);
  if (status.registered) return ` (${shown})`;
  return status.problem === 'invalid' ? ` (${shown} is not a valid shortcut)` : ` (${shown} is taken by another program)`;
}

/**
 * The two tray entries (labels and kinds). Always enabled: a press with no
 * track playing fails safely (logged, the failure chip), so a stale greyed
 * entry after boot is avoided by not computing one.
 */
export function timingReportMenuItems(
  keys: Record<TimingReportKind, { accelerator: string; registered: boolean; problem?: 'taken' | 'invalid' | null }>,
  platform: string,
): { kind: TimingReportKind; label: string }[] {
  return [
    { kind: 'early', label: `This line came early${reportKeyHint(keys.early, platform)}` },
    { kind: 'late', label: `This line came late${reportKeyHint(keys.late, platform)}` },
  ];
}
