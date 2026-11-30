import { timingCaptureFields } from '@lunisong/core/timing-report';
import { describe, expect, it } from 'vitest';
import { coerceDiagnosticFields } from '../shared/diagnostic-fields.js';
import {
  buildTimingReport,
  displayedDocumentOf,
  HOLD_GAP_MS,
  MAX_INDEX,
  MAX_PER_MINUTE,
  MAX_POSITION_MS,
  MAX_PRESS_ID,
  parseTimingCapture,
  PressGate,
  reportKeyHint,
  sourceOfKey,
  timingReportMenuItems,
} from './timing-report-logic.js';

describe('displayedDocumentOf (which document a lyrics payload put on screen)', () => {
  it('a server document: its etag, pipeline version and sync', () => {
    expect(
      displayedDocumentOf({
        key: 'youtube:abc',
        found: true,
        source: 'lunisong-server',
        sync: 'word',
        etag: 'e1',
        pipelineVersion: '2.36.0',
        lines: [],
      }),
    ).toEqual({ origin: 'server', sync: 'word', etag: 'e1', pipeline_version: '2.36.0' });
    // Missing or empty identity reads as null, never as a made-up value.
    expect(displayedDocumentOf({ found: true, source: 'lunisong-server', sync: 'line', etag: '' })).toEqual({
      origin: 'server',
      sync: 'line',
      etag: null,
      pipeline_version: null,
    });
  });

  it("the overlay's own lrclib fallback: line sync, no etag, no pipeline", () => {
    expect(displayedDocumentOf({ found: true, source: 'lrclib', lines: [] })).toEqual({
      origin: 'lrclib',
      sync: 'line',
      etag: null,
      pipeline_version: null,
    });
  });

  it('nothing on screen: a miss, an error, a search, garbage', () => {
    for (const p of [{ found: false }, { error: true }, { searching: true }, null, 'x', { found: true, source: 'other' }]) {
      expect(displayedDocumentOf(p), JSON.stringify(p)).toBeNull();
    }
  });
});

describe('parseTimingCapture (the view answer over the coerced channel)', () => {
  it('reads the numbers, a missing line or word as null', () => {
    expect(parseTimingCapture({ id: 3, kind: 'early', position_ms: 81_000, line_index: 12, word_index: 2 })).toEqual({
      id: 3,
      kind: 'early',
      refused: false,
      position_ms: 81_000,
      line_index: 12,
      word_index: 2,
    });
    expect(parseTimingCapture({ id: 3, kind: 'late', position_ms: 0 })).toEqual({
      id: 3,
      kind: 'late',
      refused: false,
      position_ms: 0,
      line_index: null,
      word_index: null,
    });
  });

  it('a refusal, and garbage', () => {
    expect(parseTimingCapture({ id: 1, kind: 'late', refused: 'idle' })).toEqual({ id: 1, kind: 'late', refused: true });
    for (const bad of [
      null,
      {},
      { id: 1, kind: 'soon', position_ms: 5 },
      { id: -1, kind: 'early', position_ms: 5 },
      { id: 1.5, kind: 'early', position_ms: 5 },
      { id: 1, kind: 'early' },
      { id: 1, kind: 'early', position_ms: -1 },
      { id: 1, kind: 'early', position_ms: 2.5 },
    ]) {
      expect(parseTimingCapture(bad), JSON.stringify(bad)).toBeNull();
    }
    // A negative or fractional index is not an index: null, not the report's death.
    expect(parseTimingCapture({ id: 1, kind: 'early', position_ms: 5, line_index: -1, word_index: 0.5 })).toMatchObject({
      line_index: null,
      word_index: null,
    });
  });
});

describe('upper bounds on what the renderer hands over', () => {
  it('index, position and id each stop at their bound', () => {
    expect([MAX_INDEX, MAX_POSITION_MS, MAX_PRESS_ID]).toEqual([100_000, 86_400_000, 2_147_483_647]);
    const at = (fields: Record<string, number>) => parseTimingCapture({ kind: 'early', ...fields });
    expect(at({ id: 1, position_ms: 5, line_index: MAX_INDEX, word_index: MAX_INDEX })).toMatchObject({
      line_index: MAX_INDEX,
      word_index: MAX_INDEX,
    });
    expect(at({ id: 1, position_ms: 5, line_index: MAX_INDEX + 1, word_index: MAX_INDEX + 1 })).toMatchObject({
      line_index: null,
      word_index: null,
    });
    expect(at({ id: 1, position_ms: MAX_POSITION_MS })).not.toBeNull();
    expect(at({ id: 1, position_ms: MAX_POSITION_MS + 1 })).toBeNull();
    expect(at({ id: MAX_PRESS_ID, position_ms: 5 })).not.toBeNull();
    expect(at({ id: MAX_PRESS_ID + 1, position_ms: 5 })).toBeNull();
  });
});

describe('sourceOfKey', () => {
  it('splits at the first colon', () => {
    expect(sourceOfKey('youtube:dQw4w9WgXcQ')).toEqual({ type: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(sourceOfKey('youtube:a:b')).toEqual({ type: 'youtube', id: 'a:b' });
    for (const bad of [null, undefined, '', 'youtube', ':abc', 'youtube:']) expect(sourceOfKey(bad)).toBeNull();
  });
});

describe('buildTimingReport', () => {
  it('fills the contract from the press, the capture, the document and the settings', () => {
    expect(
      buildTimingReport({
        trackKey: 'youtube:abc123',
        capture: { id: 1, kind: 'late', refused: false, position_ms: 81_000, line_index: 4, word_index: null },
        document: { origin: 'lrclib', sync: 'line', etag: null, pipeline_version: null },
        version: '0.32.0',
        offsetMs: -30.4,
        effectLevel: 'hype',
        pressedAt: new Date('2026-11-24T10:00:00.250Z'),
      }),
    ).toEqual({
      source: { type: 'youtube', id: 'abc123' },
      kind: 'late',
      position_ms: 81_000,
      line_index: 4,
      word_index: null,
      document: { etag: null, pipeline_version: null, sync: 'line', origin: 'lrclib' },
      client: { version: 'lunisong-overlay/0.32.0', offset_ms: -30, effect_level: 'hype' },
      pressed_at: '2026-11-24T10:00:00.250Z',
    });
  });
});

describe('PressGate (a held key sends one report; a cap per minute)', () => {
  it('a repeat closer than HOLD_GAP_MS is the same press, and the window slides', () => {
    expect(HOLD_GAP_MS).toBe(1100);
    const gate = new PressGate();
    expect(gate.press('early', 0)).toBe('go');
    expect(gate.press('early', 1099)).toBe('held');
    // Slides: still held 1 099 ms after the last repeat, released at 1 100.
    expect(gate.press('early', 2198)).toBe('held');
    expect(gate.press('early', 3298)).toBe('go');
    // The other key is its own press.
    expect(gate.press('late', 3300)).toBe('go');
  });

  it('at most MAX_PER_MINUTE reports in any 60 s', () => {
    expect(MAX_PER_MINUTE).toBe(10);
    const gate = new PressGate();
    for (let i = 0; i < 10; i += 1) expect(gate.press(i % 2 ? 'late' : 'early', i * 2000), String(i)).toBe('go');
    expect(gate.press('early', 20_000)).toBe('capped');
    // The first send was at 0: it counts until 59 999 and has left the window at 60 000.
    expect(gate.press('late', 59_999)).toBe('capped');
    expect(gate.press('early', 60_000)).toBe('go');
  });
});

// The view builds the fields, the preload coerces them, main parses them: the
// three must agree on every name (no twin of the field list may drift).
describe('a capture, end to end through the diagnostics channel', () => {
  it('survives the view -> preload -> main round trip unchanged', () => {
    const cases = [
      { snap: { position_ms: 81_000, line_index: 12, word_index: 3 }, line: 12, word: 3 },
      { snap: { position_ms: 0, line_index: 0, word_index: null }, line: 0, word: null },
      { snap: { position_ms: 5, line_index: null, word_index: null }, line: null, word: null },
    ];
    for (const { snap, line, word } of cases) {
      const crossed = coerceDiagnosticFields(timingCaptureFields(9, 'early', snap));
      expect(parseTimingCapture(crossed)).toEqual({
        id: 9,
        kind: 'early',
        refused: false,
        position_ms: snap.position_ms,
        line_index: line,
        word_index: word,
      });
    }
    expect(parseTimingCapture(coerceDiagnosticFields(timingCaptureFields(9, 'late', null)))).toEqual({
      id: 9,
      kind: 'late',
      refused: true,
    });
  });
});

describe('reportKeyHint (the tray entry)', () => {
  it('names the key, a key another program holds, or nothing for one turned off', () => {
    expect(reportKeyHint({ accelerator: 'CommandOrControl+Alt+F9', registered: true }, 'win32')).toBe(' (Ctrl+Alt+F9)');
    expect(reportKeyHint({ accelerator: 'CommandOrControl+Alt+F9', registered: true }, 'darwin')).toBe(' (Cmd+Alt+F9)');
    expect(reportKeyHint({ accelerator: 'Control+F7', registered: false }, 'win32')).toBe(
      ' (Control+F7 is taken by another program)',
    );
    expect(reportKeyHint({ accelerator: '', registered: false }, 'win32')).toBe('');
    expect(reportKeyHint({ accelerator: 'Ctrl+Nope', registered: false, problem: 'invalid' }, 'win32')).toBe(
      ' (Ctrl+Nope is not a valid shortcut)',
    );
    expect(reportKeyHint({ accelerator: 'Control+F7', registered: false, problem: 'taken' }, 'win32')).toBe(
      ' (Control+F7 is taken by another program)',
    );
  });

  it('the tray entries: both kinds, the hints, and no enabled gate to go stale', () => {
    const items = timingReportMenuItems(
      {
        early: { accelerator: 'CommandOrControl+Alt+F9', registered: true, problem: null },
        late: { accelerator: '', registered: false, problem: null },
      },
      'win32',
    );
    expect(items).toEqual([
      { kind: 'early', label: 'This line came early (Ctrl+Alt+F9)' },
      { kind: 'late', label: 'This line came late' },
    ]);
    for (const item of items) expect(item).not.toHaveProperty('enabled');
  });
});
