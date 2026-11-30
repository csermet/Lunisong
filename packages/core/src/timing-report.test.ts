import { describe, expect, it } from 'vitest';
import {
  parseTimingReportEvent,
  REPORT_CHIP_MS,
  reportChipText,
  timingCaptureFields,
} from './timing-report.js';

describe('parseTimingReportEvent (from the host, untrusted)', () => {
  it('a capture and a result', () => {
    expect(parseTimingReportEvent({ phase: 'capture', id: 0, kind: 'early' })).toEqual({
      phase: 'capture',
      id: 0,
      kind: 'early',
    });
    expect(parseTimingReportEvent({ phase: 'result', id: 7, kind: 'late', ok: false })).toEqual({
      phase: 'result',
      id: 7,
      kind: 'late',
      ok: false,
    });
  });

  it('garbage is ignored', () => {
    for (const bad of [
      null,
      'capture',
      { phase: 'capture', id: -1, kind: 'early' },
      { phase: 'capture', id: 1.5, kind: 'early' },
      { phase: 'capture', id: 1, kind: 'soon' },
      { phase: 'result', id: 1, kind: 'late' },
      { phase: 'result', id: 1, kind: 'late', ok: 'no' },
      { phase: 'other', id: 1, kind: 'late', ok: true },
    ]) {
      expect(parseTimingReportEvent(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('the chip and the capture fields', () => {
  it('chip text per kind, and the failure variant', () => {
    expect(reportChipText('early', false)).toBe('◀ early');
    expect(reportChipText('late', false)).toBe('late ▶');
    expect(reportChipText('early', true)).toBe('◀ early ✕');
    expect(reportChipText('late', true)).toBe('late ▶ ✕');
    expect(REPORT_CHIP_MS).toBe(1100);
  });

  it('flat fields: no line or word left out rather than null; a refusal names itself', () => {
    expect(timingCaptureFields(3, 'early', { position_ms: 81_000, line_index: 12, word_index: 0 })).toEqual({
      id: 3,
      kind: 'early',
      position_ms: 81_000,
      line_index: 12,
      word_index: 0,
    });
    expect(timingCaptureFields(4, 'late', { position_ms: 0, line_index: null, word_index: null })).toEqual({
      id: 4,
      kind: 'late',
      position_ms: 0,
    });
    expect(timingCaptureFields(5, 'late', null)).toEqual({ id: 5, kind: 'late', refused: 'idle' });
  });
});
