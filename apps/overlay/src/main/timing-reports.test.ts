import { describe, expect, it } from 'vitest';
import { LunisongServerClient } from './lunisong-server.js';
import type { DisplayedDocument } from './timing-report-logic.js';
import {
  CAPTURE_WAIT_MS,
  registerReportKeys,
  TimingReporter,
  unregisterReportKeys,
  type TimingReportEventOut,
} from './timing-reports.js';

/**
 * The contract, as the coordinator wrote it (POST /v1/reports/timing): every
 * key, its type, nothing else. Written out here rather than imported from the
 * code under test, so a drift on either side shows.
 */
function contractProblems(body: unknown): string[] {
  const problems: string[] = [];
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const keysAre = (v: Record<string, unknown>, keys: string[], at: string) => {
    const got = Object.keys(v).sort().join(',');
    if (got !== [...keys].sort().join(',')) problems.push(`${at}: keys ${got}`);
  };
  const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
  const intOrNull = (v: unknown) => v === null || isInt(v);
  const strOrNull = (v: unknown) => v === null || typeof v === 'string';
  if (!isObj(body)) return ['body is not an object'];
  keysAre(body, ['source', 'kind', 'position_ms', 'line_index', 'word_index', 'document', 'client', 'pressed_at'], 'body');
  const source = body['source'];
  if (!isObj(source) || source['type'] !== 'youtube' || typeof source['id'] !== 'string') problems.push('source');
  else keysAre(source, ['type', 'id'], 'source');
  if (body['kind'] !== 'early' && body['kind'] !== 'late') problems.push('kind');
  if (!isInt(body['position_ms'])) problems.push('position_ms');
  if (!intOrNull(body['line_index'])) problems.push('line_index');
  if (!intOrNull(body['word_index'])) problems.push('word_index');
  const doc = body['document'];
  if (!isObj(doc)) problems.push('document');
  else {
    keysAre(doc, ['etag', 'pipeline_version', 'sync', 'origin'], 'document');
    if (!strOrNull(doc['etag'])) problems.push('document.etag');
    if (!strOrNull(doc['pipeline_version'])) problems.push('document.pipeline_version');
    if (!['word', 'line', null].includes(doc['sync'] as string | null)) problems.push('document.sync');
    if (doc['origin'] !== 'server' && doc['origin'] !== 'lrclib') problems.push('document.origin');
  }
  const client = body['client'];
  if (!isObj(client)) problems.push('client');
  else {
    keysAre(client, ['version', 'offset_ms', 'effect_level'], 'client');
    if (typeof client['version'] !== 'string' || !/^lunisong-overlay\/\S+$/.test(client['version'])) problems.push('client.version');
    if (!isInt(client['offset_ms'])) problems.push('client.offset_ms');
    if (typeof client['effect_level'] !== 'string') problems.push('client.effect_level');
  }
  const pressed = body['pressed_at'];
  if (typeof pressed !== 'string' || Number.isNaN(Date.parse(pressed)) || !/^\d{4}-\d\d-\d\dT/.test(pressed)) {
    problems.push('pressed_at');
  }
  return problems;
}

type Answer = { status: number; body?: unknown } | 'network-error' | 'hang';

/**
 * A Lunisong server that records every request and answers from a script. A
 * network error carries the key in its message (a worst case: the client's
 * own log line is the one place `String(err)` is printed); 'hang' never
 * answers until the request's signal aborts.
 */
function fakeServer(answers: Answer[]) {
  const requests: { url: string; method: string; headers: Record<string, string>; body: unknown; signal: unknown }[] =
    [];
  const clientLog: string[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    requests.push({
      url,
      method: String(init.method),
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
      signal: init.signal,
    });
    const answer = answers.shift() ?? { status: 500 };
    if (answer === 'network-error') throw new TypeError('fetch failed: Authorization: Bearer ksh_test refused');
    if (answer === 'hang') {
      return new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status });
  }) as unknown as typeof fetch;
  const client = new LunisongServerClient({
    baseUrl: 'http://lunisong.test',
    apiKey: 'ksh_test',
    cacheDir: '/nonexistent',
    fetchFn,
    log: (line) => clientLog.push(line),
    reportTimeoutMs: 30,
  });
  return { client, requests, clientLog };
}

const SERVER_DOC: DisplayedDocument = { origin: 'server', sync: 'word', etag: 'abc', pipeline_version: '2.36.0' };

function rig(
  opts: {
    answers?: Answer[];
    key?: string | null;
    doc?: DisplayedDocument | null;
    server?: boolean;
    effectLevel?: string;
  } = {},
) {
  const server = fakeServer(opts.answers ?? [{ status: 201, body: { id: '0b5c' } }]);
  const events: TimingReportEventOut[] = [];
  const logs: string[] = [];
  let now = 1_000_000;
  let key = opts.key === undefined ? 'youtube:dQw4w9WgXcQ' : opts.key;
  let doc = opts.doc === undefined ? SERVER_DOC : opts.doc;
  const reporter = new TimingReporter({
    client: () => (opts.server === false ? null : server.client),
    currentTrackKey: () => key,
    displayedFor: (k) => (k === key ? doc : null),
    settings: () => ({ offsetMs: 50, effectLevel: opts.effectLevel ?? 'hype' }),
    version: '0.32.0',
    toView: (e) => events.push(e),
    now: () => now,
    log: (l) => logs.push(l),
  });
  return {
    reporter,
    server,
    events,
    logs,
    advance: (ms: number) => (now += ms),
    setKey: (k: string | null) => (key = k),
    setDoc: (d: DisplayedDocument | null) => (doc = d),
  };
}

describe('TimingReporter, against a fake Lunisong server', () => {
  it('a press: capture asked, the view answers, one POST in the contract shape, success reported', async () => {
    const r = rig();
    r.reporter.press('early');
    expect(r.events).toEqual([{ phase: 'capture', id: 1, kind: 'early' }]);
    r.advance(4);
    await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 81_000, line_index: 12, word_index: 3 });
    expect(r.server.requests).toHaveLength(1);
    const request = r.server.requests[0]!;
    expect(request.url).toBe('http://lunisong.test/v1/reports/timing');
    expect(request.method).toBe('POST');
    // Authenticated exactly like the lyrics read.
    expect(request.headers['Authorization']).toBe('Bearer ksh_test');
    expect(request.headers['content-type']).toBe('application/json');
    expect(contractProblems(request.body)).toEqual([]);
    expect(request.body).toEqual({
      source: { type: 'youtube', id: 'dQw4w9WgXcQ' },
      kind: 'early',
      position_ms: 81_000,
      line_index: 12,
      word_index: 3,
      document: { etag: 'abc', pipeline_version: '2.36.0', sync: 'word', origin: 'server' },
      client: { version: 'lunisong-overlay/0.32.0', offset_ms: 50, effect_level: 'hype' },
      // The PRESS time, not the time the view answered.
      pressed_at: new Date(1_000_000).toISOString(),
    });
    expect(r.events.at(-1)).toEqual({ phase: 'result', id: 1, kind: 'early', ok: true });
    // No key material in what was logged, by the reporter or by the client.
    expect(r.logs.join('\n')).not.toContain('ksh_test');
    expect(r.server.clientLog.join('\n')).not.toContain('ksh_test');
  });

  it('the effect level and the offset are the live settings, not constants', async () => {
    const r = rig({ effectLevel: 'off' });
    r.reporter.press('early');
    await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 5 });
    expect(r.server.requests[0]!.body).toMatchObject({ client: { effect_level: 'off', offset_ms: 50 } });
  });

  it('the document is the one on screen AT the press (an upgrade mid-round-trip does not pair)', async () => {
    const r = rig({ doc: { origin: 'lrclib', sync: 'line', etag: null, pipeline_version: null } });
    r.reporter.press('late');
    r.setDoc(SERVER_DOC); // the server's document lands before the view answers
    await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'late', position_ms: 5, line_index: 3 });
    expect(r.server.requests[0]!.body).toMatchObject({
      line_index: 3,
      document: { origin: 'lrclib', etag: null, pipeline_version: null, sync: 'line' },
    });
  });

  it('early and late inside one round trip both go; a same-kind press with no answer yet is dropped loudly', async () => {
    const both = rig({ answers: [{ status: 201 }, { status: 201 }] });
    both.reporter.press('early');
    both.reporter.press('late');
    await both.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 5 });
    await both.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 2, kind: 'late', position_ms: 6 });
    expect(both.server.requests.map((q) => (q.body as { kind: string }).kind)).toEqual(['early', 'late']);

    const again = rig();
    again.reporter.press('early');
    again.advance(1200); // past the held-key window, the first capture never came
    again.reporter.press('early');
    expect(again.events).toEqual([
      { phase: 'capture', id: 1, kind: 'early' },
      { phase: 'result', id: 1, kind: 'early', ok: false },
      { phase: 'capture', id: 2, kind: 'early' },
    ]);
  });

  it('a server that never answers: each attempt ends at the timeout, then the press fails', async () => {
    const r = rig({ answers: ['hang', 'hang'] });
    r.reporter.press('early');
    await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 5 });
    expect(r.server.requests).toHaveLength(2);
    for (const q of r.server.requests) expect(q.signal).toBeInstanceOf(AbortSignal);
    expect(r.events.at(-1)).toEqual({ phase: 'result', id: 1, kind: 'early', ok: false });
  }, 2000);

  it('a line in an interlude and an lrclib document still fit the contract', async () => {
    const r = rig({ doc: { origin: 'lrclib', sync: 'line', etag: null, pipeline_version: null } });
    r.reporter.press('late');
    await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'late', position_ms: 0 });
    expect(contractProblems(r.server.requests[0]!.body)).toEqual([]);
    expect(r.server.requests[0]!.body).toMatchObject({
      line_index: null,
      word_index: null,
      document: { origin: 'lrclib', etag: null, pipeline_version: null, sync: 'line' },
    });
  });

  it('one retry after a network error, then success', async () => {
    const r = rig({ answers: ['network-error', { status: 201, body: { id: 'x' } }] });
    r.reporter.press('late');
    await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'late', position_ms: 5 });
    expect(r.server.requests).toHaveLength(2);
    expect(r.events.at(-1)).toMatchObject({ phase: 'result', ok: true });
  });

  it('two network errors: dropped, the failure chip asked for, nothing queued', async () => {
    const r = rig({ answers: ['network-error', 'network-error', { status: 201 }] });
    r.reporter.press('late');
    await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'late', position_ms: 5 });
    expect(r.server.requests).toHaveLength(2);
    expect(r.events.at(-1)).toEqual({ phase: 'result', id: 1, kind: 'late', ok: false });
    // The client logged both errors - with the key cut out of them.
    expect(r.server.clientLog).toHaveLength(2);
    expect(r.server.clientLog.join('\n')).toContain('[key]');
    expect(r.server.clientLog.join('\n')).not.toContain('ksh_test');
  });

  it('an HTTP answer is not retried (429, 500)', async () => {
    for (const status of [429, 500, 401]) {
      const r = rig({ answers: [{ status }, { status: 201 }] });
      r.reporter.press('early');
      await r.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 5 });
      expect(r.server.requests, String(status)).toHaveLength(1);
      expect(r.events.at(-1)).toMatchObject({ phase: 'result', ok: false });
    }
  });

  it('a held key sends one report', async () => {
    const r = rig();
    r.reporter.press('early');
    for (let i = 0; i < 20; i += 1) {
      r.advance(33); // the OS repeating the hotkey
      r.reporter.press('early');
    }
    expect(r.events.filter((e) => e.phase === 'capture')).toHaveLength(1);
  });

  it('no server: nothing; no track or no lyrics on screen: the failure chip and no capture', () => {
    const none = rig({ server: false });
    none.reporter.press('early');
    expect(none.events).toEqual([]);
    const noTrack = rig({ key: null });
    noTrack.reporter.press('early');
    expect(noTrack.events).toEqual([{ phase: 'result', id: 1, kind: 'early', ok: false }]);
    const noLyrics = rig({ doc: null });
    noLyrics.reporter.press('late');
    expect(noLyrics.events).toEqual([{ phase: 'result', id: 1, kind: 'late', ok: false }]);
  });

  it('the view refusing (nothing playing), a stale or foreign answer, a changed track: no POST', async () => {
    const refused = rig();
    refused.reporter.press('early');
    await refused.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', refused: 'idle' });
    expect(refused.server.requests).toHaveLength(0);

    const stale = rig();
    stale.reporter.press('early');
    await stale.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 99, kind: 'early', position_ms: 5 });
    await stale.reporter.onCapture('youtube:dQw4w9WgXcQ', { kind: 'early', position_ms: 5 });
    expect(stale.server.requests).toHaveLength(0);

    const moved = rig();
    moved.reporter.press('early');
    moved.setKey('youtube:other');
    await moved.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 5 });
    expect(moved.server.requests).toHaveLength(0);
    expect(moved.events.at(-1)).toMatchObject({ phase: 'result', ok: false });
  });

  it('an answer later than CAPTURE_WAIT_MS is dropped; exactly at it still counts', async () => {
    expect(CAPTURE_WAIT_MS).toBe(1000);
    const late = rig();
    late.reporter.press('early');
    late.advance(1001);
    await late.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 5 });
    expect(late.server.requests).toHaveLength(0);
    const onTime = rig();
    onTime.reporter.press('early');
    onTime.advance(1000);
    await onTime.reporter.onCapture('youtube:dQw4w9WgXcQ', { id: 1, kind: 'early', position_ms: 5 });
    expect(onTime.server.requests).toHaveLength(1);
  });
});

describe('registerReportKeys', () => {
  function registry(behaviour: Record<string, 'ok' | 'taken' | 'throws'>) {
    const live = new Map<string, () => void>();
    return {
      live,
      register(accelerator: string, cb: () => void) {
        const b = behaviour[accelerator] ?? 'ok';
        if (b === 'throws') throw new Error('bad accelerator');
        if (b === 'taken') return false;
        live.set(accelerator, cb);
        return true;
      },
      unregister(accelerator: string) {
        live.delete(accelerator);
      },
    };
  }

  it('registers both, presses reach the reporter, and they are released again', () => {
    const reg = registry({});
    const pressed: string[] = [];
    const logs: string[] = [];
    const status = registerReportKeys(reg, { early: 'A+F9', late: 'A+F10' }, (k) => pressed.push(k), (l) => logs.push(l));
    expect(status).toEqual({
      early: { accelerator: 'A+F9', registered: true, problem: null },
      late: { accelerator: 'A+F10', registered: true, problem: null },
    });
    reg.live.get('A+F10')!();
    expect(pressed).toEqual(['late']);
    unregisterReportKeys(reg, status);
    expect(reg.live.size).toBe(0);
    expect(logs).toEqual([]);
  });

  it('a key held by another program or rejected is logged once and never thrown; "" is off', () => {
    const reg = registry({ 'A+F9': 'taken', 'Bad!': 'throws' });
    const logs: string[] = [];
    const status = registerReportKeys(reg, { early: 'A+F9', late: 'Bad!' }, () => {}, (l) => logs.push(l));
    expect(status.early).toEqual({ accelerator: 'A+F9', registered: false, problem: 'taken' });
    expect(status.late).toEqual({ accelerator: 'Bad!', registered: false, problem: 'invalid' });
    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain('A+F9');
    expect(logs[1]).toContain('Bad!');
    const off = registerReportKeys(reg, { early: '', late: '' }, () => {}, (l) => logs.push(l));
    expect(off).toEqual({
      early: { accelerator: '', registered: false, problem: null },
      late: { accelerator: '', registered: false, problem: null },
    });
    expect(logs).toHaveLength(2);
    unregisterReportKeys(reg, null); // nothing registered: nothing to do
  });
});
