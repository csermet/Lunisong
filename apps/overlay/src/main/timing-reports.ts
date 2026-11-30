/**
 * Timing reports, the main process's wiring (the owner's correction loop,
 * 2026-11-24). A press comes from a global shortcut or the tray; the view is
 * asked what was on screen at that moment (the truth of the display lives
 * there: its clock, its line, its word); its answer comes back over the
 * diagnostics channel and leaves as ONE report to the Lunisong server. The screen
 * changes by nothing but the view's brief chip. Electron-free: the shortcut
 * registry and the HTTP client come in as dependencies, so tests drive it with
 * fakes.
 */
import {
  buildTimingReport,
  parseTimingCapture,
  PressGate,
  type DisplayedDocument,
  type TimingReportBody,
  type TimingReportKind,
} from './timing-report-logic.js';
import type { TimingReportOutcome } from './lunisong-server.js';

/** What the view is told (timing-report.ts TimingReportEvent, before validation). */
export type TimingReportEventOut =
  | { phase: 'capture'; id: number; kind: TimingReportKind }
  | { phase: 'result'; id: number; kind: TimingReportKind; ok: boolean };

export interface TimingReporterDeps {
  /** The configured server's client, or null (then a press does nothing). */
  client: () => { postTimingReport(body: TimingReportBody): Promise<TimingReportOutcome> } | null;
  /** The track playing now (the source latch's key), or null. */
  currentTrackKey: () => string | null;
  /** The document the screen shows for `key` (from the lyrics main sent), or null. */
  displayedFor: (key: string) => DisplayedDocument | null;
  /** The user's timing offset (the number in the tray) and the effect level. */
  settings: () => { offsetMs: number; effectLevel: string };
  version: string;
  /** To the view, NOT through the replay store: a press must never be replayed. */
  toView: (event: TimingReportEventOut) => void;
  now: () => number;
  log: (line: string) => void;
}

/** The view answers within a frame; past this the press is dropped (no renderer). */
export const CAPTURE_WAIT_MS = 1000;

interface PendingPress {
  id: number;
  kind: TimingReportKind;
  key: string;
  pressedAt: number;
  /** The document on screen AT the press: an upgrade landing mid-round-trip must not pair. */
  document: DisplayedDocument;
}

export class TimingReporter {
  private readonly gate = new PressGate();
  private seq = 0;
  /** One press in flight per kind: early and late inside one round trip both go out. */
  private readonly pending = new Map<TimingReportKind, PendingPress>();

  constructor(private readonly deps: TimingReporterDeps) {}

  /** One press of "early" / "late" (a shortcut or the tray). */
  press(kind: TimingReportKind): void {
    if (this.deps.client() === null) return;
    const now = this.deps.now();
    const verdict = this.gate.press(kind, now);
    if (verdict === 'held') return; // a held key: the first press already counts
    const id = (this.seq += 1);
    if (verdict === 'capped') {
      this.deps.log('timing report: more than the client allows per minute - not sent');
      this.deps.toView({ phase: 'result', id, kind, ok: false });
      return;
    }
    const key = this.deps.currentTrackKey();
    const document = key === null ? null : this.deps.displayedFor(key);
    if (key === null || document === null) {
      this.deps.log(`timing report (${kind}): ${key === null ? 'no track' : 'no lyrics on screen'} - not sent`);
      this.deps.toView({ phase: 'result', id, kind, ok: false });
      return;
    }
    const dropped = this.pending.get(kind);
    if (dropped) {
      // Its capture never came back (no renderer, or a slower one): say so.
      this.deps.log(`timing report (${kind}): the view never answered an earlier press - not sent`);
      this.deps.toView({ phase: 'result', id: dropped.id, kind, ok: false });
    }
    this.pending.set(kind, { id, kind, key, pressedAt: now, document });
    this.deps.toView({ phase: 'capture', id, kind });
  }

  /** The view's answer (`timing_report` on the diagnostics channel). */
  async onCapture(trackKey: string | null, fields: unknown): Promise<void> {
    const capture = parseTimingCapture(fields);
    const pending = capture ? this.pending.get(capture.kind) : undefined;
    if (!capture || !pending || capture.id !== pending.id) return; // stale or foreign
    this.pending.delete(capture.kind);
    const fail = (why: string): void => {
      this.deps.log(`timing report (${pending.kind}): ${why} - not sent`);
      this.deps.toView({ phase: 'result', id: pending.id, kind: pending.kind, ok: false });
    };
    if (capture.refused) {
      // The view already shows the failure chip; nothing played at the press.
      this.deps.log(`timing report (${pending.kind}): nothing playing at the press - not sent`);
      return;
    }
    if (this.deps.now() - pending.pressedAt > CAPTURE_WAIT_MS) return fail('the view answered too late');
    if (trackKey !== pending.key || this.deps.currentTrackKey() !== pending.key) return fail('the track changed');
    const document = pending.document;
    const client = this.deps.client();
    if (!client) return fail('no server any more');
    const { offsetMs, effectLevel } = this.deps.settings();
    const body = buildTimingReport({
      trackKey: pending.key,
      capture,
      document,
      version: this.deps.version,
      offsetMs,
      effectLevel,
      pressedAt: new Date(pending.pressedAt),
    });
    if (!body) return fail('the track has no source id');
    const outcome = await client.postTimingReport(body);
    if (outcome.ok) {
      this.deps.log(
        `timing report (${body.kind}) sent: line ${body.line_index ?? '-'} at ${body.position_ms} ms` +
          (outcome.id ? ` (id ${outcome.id})` : ''),
      );
      this.deps.toView({ phase: 'result', id: pending.id, kind: pending.kind, ok: true });
    } else {
      fail(outcome.status === null ? 'the server did not answer' : `the server said HTTP ${outcome.status}`);
    }
  }
}

/** The part of Electron's globalShortcut this needs. */
export interface ShortcutRegistry {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

/**
 * Per kind: the accelerator, whether it is live, and if not why: another
 * program holds it (`taken`) or Electron rejected it (`invalid`); "" = off.
 */
export type ReportKeyStatus = Record<TimingReportKind, ReportKeyState>;
export interface ReportKeyState {
  accelerator: string;
  registered: boolean;
  problem: 'taken' | 'invalid' | null;
}

/**
 * Registers both shortcuts. One that Electron rejects or another program
 * holds is logged ONCE here and reported back (the tray shows it), never
 * thrown: a missing shortcut must not cost the overlay.
 */
export function registerReportKeys(
  registry: ShortcutRegistry,
  keys: Record<TimingReportKind, string>,
  onPress: (kind: TimingReportKind) => void,
  log: (line: string) => void,
): ReportKeyStatus {
  const status = {} as ReportKeyStatus;
  for (const kind of ['early', 'late'] as const) {
    const accelerator = keys[kind];
    let registered = false;
    let problem: ReportKeyState['problem'] = null;
    if (accelerator !== '') {
      try {
        registered = registry.register(accelerator, () => onPress(kind));
        if (!registered) {
          problem = 'taken';
          log(`timing report: ${accelerator} (${kind}) could not be registered - taken by another program?`);
        }
      } catch (err) {
        problem = 'invalid';
        log(`timing report: ${accelerator} (${kind}) is not a usable shortcut (${String(err).slice(0, 80)})`);
      }
    }
    status[kind] = { accelerator, registered, problem };
  }
  return status;
}

/** Releases what registerReportKeys took. */
export function unregisterReportKeys(registry: ShortcutRegistry, status: ReportKeyStatus | null): void {
  if (!status) return;
  for (const kind of ['early', 'late'] as const) {
    const { accelerator, registered } = status[kind];
    if (registered) registry.unregister(accelerator);
  }
}
