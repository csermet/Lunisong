/**
 * lunisong-server HTTP client (overlay main process).
 *
 * The server is OPTIONAL infrastructure: one BLOCKING attempt per track start
 * with a short timeout, disk cache with ETag revalidation, and every failure
 * path degrades silently (the caller falls back to lrclib, and since 0.14.0
 * retries in the background — see the orchestrator's selfHeal). With no server
 * configured this module is never constructed — the code path stays
 * byte-for-byte the serverless behavior (plan R-F3-8).
 */
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mapDocument } from '@lunisong/core/document';
import { cacheFileName, type ServerLyricsResult } from './lunisong-server-logic.js';
import {
  parseIngestOutcome,
  parseJobState,
  type IngestOutcome,
  type JobState,
} from './job-watch-logic.js';
import type { TimingReportBody } from './timing-report-logic.js';

const REQUEST_TIMEOUT_MS = 5_000;
const ENQUEUE_TIMEOUT_MS = 10_000;
/** A timing report is a key press: it either goes now or not at all. */
export const REPORT_TIMEOUT_MS = 3_000;

/** A timing report's fate: 201 (the server's id, when it gave one) or why not. */
export type TimingReportOutcome = { ok: true; id: string | null } | { ok: false; status: number | null };

interface CacheEntry {
  etag: string | null;
  document: unknown;
}

export interface LunisongServerClientOptions {
  baseUrl: string; // already normalized (normalizeServerUrl)
  apiKey: string;
  cacheDir: string;
  fetchFn: typeof fetch;
  log?: (line: string) => void;
  /** Test seam: the timing report's timeout (REPORT_TIMEOUT_MS by default). */
  reportTimeoutMs?: number;
}

export interface IngestSource {
  type: string;
  id: string;
}

export class LunisongServerClient {
  private readonly log: (line: string) => void;

  constructor(private readonly opts: LunisongServerClientOptions) {
    this.log = opts.log ?? (() => {});
  }

  private cachePath(sourceType: string, sourceId: string): string {
    return join(this.opts.cacheDir, cacheFileName(sourceType, sourceId));
  }

  private async readCache(path: string): Promise<CacheEntry | null> {
    try {
      return JSON.parse(await readFile(path, 'utf8')) as CacheEntry;
    } catch {
      return null;
    }
  }

  /** An error as a log fragment, with the API key cut out wherever it appears. */
  private redacted(err: unknown): string {
    const text = String(err);
    return (this.opts.apiKey ? text.split(this.opts.apiKey).join('[key]') : text).slice(0, 80);
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.opts.apiKey}`, ...extra };
  }

  /** ONE conditional GET per call — no retry loop here. The caller makes one
   * blocking call per track start; the orchestrator's background probe may
   * call again after an error (Faz 6.7 P3). */
  async getProcessed(
    sourceType: string,
    sourceId: string,
    signal?: AbortSignal,
  ): Promise<ServerLyricsResult> {
    const path = this.cachePath(sourceType, sourceId);
    const cached = await this.readCache(path);

    const url =
      `${this.opts.baseUrl}/v1/lyrics/` +
      `${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}`;
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.opts.fetchFn(url, {
        headers: this.headers(cached?.etag ? { 'If-None-Match': `"${cached.etag}"` } : {}),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      return this.staleOrError(cached, `unreachable (${String(err).slice(0, 120)})`);
    }

    if (response.status === 304 && cached) {
      const payload = mapDocument(cached.document);
      return payload ? { ...payload, etag: cached.etag } : { error: true };
    }
    if (response.status === 404) {
      // The track is genuinely unprocessed — a stale cache entry must go too.
      await unlink(path).catch(() => {});
      return { found: false };
    }
    if (!response.ok) {
      return this.staleOrError(cached, `HTTP ${response.status}`);
    }

    let document: unknown;
    try {
      document = await response.json();
    } catch {
      return this.staleOrError(cached, 'invalid JSON body');
    }
    const payload = mapDocument(document);
    if (payload === null) {
      // Malformed document: do NOT cache it, and don't serve a stale one that
      // may be equally broken.
      this.log(`lunisong-server: malformed document for ${sourceType}:${sourceId}`);
      return { error: true };
    }

    const etag = response.headers.get('etag')?.replaceAll('"', '').replace(/^W\//, '') ?? null;
    await mkdir(this.opts.cacheDir, { recursive: true }).catch(() => {});
    await writeFile(path, JSON.stringify({ etag, document } satisfies CacheEntry)).catch((err) =>
      this.log(`lunisong-server: cache write failed (${String(err).slice(0, 120)})`),
    );
    // A 200 under If-None-Match: the server's document differs from the one
    // this client knew. The 304 path deliberately does NOT set this.
    return { ...payload, fresh: true, etag };
  }

  private staleOrError(cached: CacheEntry | null, reason: string): ServerLyricsResult {
    if (cached) {
      const payload = mapDocument(cached.document);
      if (payload) {
        this.log(`lunisong-server: ${reason} — serving the cached document`);
        // SAY that it is stale. Without this the caller cannot tell a cache
        // fallback from a live hit: the screen fills, nothing looks wrong, and
        // a document that has since been reprocessed never gets re-fetched for
        // the rest of the song.
        return { ...payload, stale: true, etag: cached.etag };
      }
    }
    this.log(`lunisong-server: ${reason} — falling back`);
    return { error: true };
  }

  /** Operator-approved contribute-back (Faz 5 P6). The server gates hard
   * (409 disabled / 422 not-publishable) — this only carries the intent. A
   * 202 reports the LEDGER state (queued/published/dry_run/failed), not a
   * blanket "accepted" (reviewer: honesty over optimism). */
  async requestPublish(source: IngestSource): Promise<string> {
    try {
      const response = await this.opts.fetchFn(`${this.opts.baseUrl}/v1/publish-requests`, {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ source }),
        signal: AbortSignal.timeout(ENQUEUE_TIMEOUT_MS),
      });
      if (response.status === 202) {
        try {
          const body = (await response.json()) as { status?: unknown };
          return typeof body.status === 'string' ? body.status : 'accepted';
        } catch {
          return 'accepted';
        }
      }
      if (response.status === 409) return 'disabled';
      if (response.status === 422) return 'rejected';
      if (response.status === 404) return 'not_found';
      return 'error';
    } catch {
      return 'error';
    }
  }

  /** Ingest (R-9 gate fires it). Errors are logged, never surfaced; the
   * answer names the job, so the caller can watch it (null = nothing to watch). */
  async enqueue(
    source: IngestSource,
    hints: Record<string, unknown>,
  ): Promise<IngestOutcome | null> {
    try {
      const response = await this.opts.fetchFn(`${this.opts.baseUrl}/v1/ingest`, {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ source, hints }),
        signal: AbortSignal.timeout(ENQUEUE_TIMEOUT_MS),
      });
      if (!(response.ok || response.status === 202)) {
        this.log(`lunisong-server: enqueue rejected (HTTP ${response.status})`);
        return null;
      }
      const outcome = parseIngestOutcome(await response.json().catch(() => null));
      this.log(
        `lunisong-server: enqueued ${source.type}:${source.id}` +
          (outcome ? ` (job ${outcome.status}${outcome.reused ? ', reused' : ''})` : ''),
      );
      return outcome;
    } catch (err) {
      this.log(`lunisong-server: enqueue failed (${String(err).slice(0, 120)})`);
      return null;
    }
  }

  /**
   * One timing report (the owner's correction loop): fire and forget, a short
   * timeout, ONE retry when the request never got an answer (network error or
   * timeout), none on an HTTP answer — a 4xx/5xx/429 would say the same again.
   * Nothing is queued: a report that cannot go now is dropped and logged.
   * Logged lines name the outcome only (no key, no lyric text).
   */
  async postTimingReport(body: TimingReportBody): Promise<TimingReportOutcome> {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let response: Response;
      try {
        response = await this.opts.fetchFn(`${this.opts.baseUrl}/v1/reports/timing`, {
          method: 'POST',
          headers: this.headers({ 'content-type': 'application/json' }),
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.opts.reportTimeoutMs ?? REPORT_TIMEOUT_MS),
        });
      } catch (err) {
        this.log(`lunisong-server: timing report attempt ${attempt} got no answer (${this.redacted(err)})`);
        continue;
      }
      if (response.status === 201) {
        const answer = (await response.json().catch(() => null)) as { id?: unknown } | null;
        return { ok: true, id: typeof answer?.id === 'string' ? answer.id : null };
      }
      this.log(`lunisong-server: timing report refused (HTTP ${response.status})`);
      return { ok: false, status: response.status };
    }
    return { ok: false, status: null };
  }

  /** One job-status read; null on any failure (the watch just asks again). */
  async getJob(jobId: string, signal?: AbortSignal): Promise<JobState | null> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    try {
      const response = await this.opts.fetchFn(
        `${this.opts.baseUrl}/v1/jobs/${encodeURIComponent(jobId)}`,
        {
          headers: this.headers(),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        },
      );
      if (!response.ok) return null;
      return parseJobState(await response.json());
    } catch {
      return null;
    }
  }
}
