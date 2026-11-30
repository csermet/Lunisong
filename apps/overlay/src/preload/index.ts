/**
 * Preload: exposes a deliberately narrow, subscribe-only bridge. The renderer
 * never gets direct Node/Electron access (contextIsolation + sandbox stay on).
 */
import { contextBridge, ipcRenderer } from 'electron';
import { coerceDiagnosticFields } from '../shared/diagnostic-fields.js';
import { LUNISONG_VERSION } from '../shared/version.js';

type Listener = (payload: unknown) => void;

function subscribe(channel: string) {
  return (listener: Listener) => {
    const wrapped = (_event: unknown, payload: unknown) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  };
}

contextBridge.exposeInMainWorld('lunisong', {
  version: LUNISONG_VERSION,
  onTrack: subscribe('lunisong:track'),
  onPlayback: subscribe('lunisong:playback'),
  onLyrics: subscribe('lunisong:lyrics'),
  onConnection: subscribe('lunisong:connection'),
  onSourceGone: subscribe('lunisong:source-gone'),
  onSettings: subscribe('lunisong:settings'),
  /** Timing reports: capture the moment of a key press / its send failed (timing-reports.ts). */
  onTimingReport: subscribe('lunisong:timing-report'),
  /** Flip window interactivity (click-through ↔ draggable) on hover. */
  setInteractive: (interactive: boolean) =>
    ipcRenderer.send('lunisong:set-interactive', interactive === true),
  /** Manual window dragging (app-region would swallow mouse events). */
  dragStart: () => ipcRenderer.send('lunisong:drag-start'),
  dragEnd: () => ipcRenderer.send('lunisong:drag-end'),
  /** Ctrl+scroll opacity nudge; main clamps, persists and broadcasts back. */
  adjustOpacity: (deltaSteps: number) => ipcRenderer.send('lunisong:adjust-opacity', deltaSteps),
  /** Ctrl+Shift+scroll timing-offset nudge (the opacity gesture's twin). */
  adjustTimingOffset: (deltaSteps: number) =>
    ipcRenderer.send('lunisong:adjust-timing-offset', deltaSteps),
  /** Right-click on the box: pop the Lunisong menu (same one the tray serves). */
  openMenu: () => ipcRenderer.send('lunisong:open-menu'),
  /** Timing-offset prompt window: submit a typed value (main clamps) / close. */
  submitTimingOffset: (value: number) =>
    ipcRenderer.send('lunisong:timing-offset-submit', Number(value)),
  /** Server-settings prompt (Faz 6 P6): key = null means "keep stored key". */
  submitServerSettings: (url: string, key: string | null, mirror: string) =>
    ipcRenderer.send('lunisong:server-settings-submit', {
      url: String(url),
      key: key === null ? null : String(key),
      mirror: String(mirror),
    }),
  cancelPrompt: () => ipcRenderer.send('lunisong:timing-offset-cancel'),
  /** Diagnostic line, printed to the overlay's terminal. */
  log: (line: string) => ipcRenderer.send('lunisong:rlog', String(line)),
  /**
   * One narrow diagnostics channel (Faz 6.7 P2): the renderer names an event
   * kind and hands over numbers, main decides whether anyone is listening.
   * Coerced here so a renderer bug cannot post arbitrary shapes. `fields`
   * carries a kind's own flat numbers (reason clock_stats).
   */
  reportAnomaly: (
    reason: string,
    deltaMs: number,
    positionMs: number,
    trackKey?: string | null,
    fields?: unknown,
  ) =>
    ipcRenderer.send('lunisong:anomaly', {
      reason: String(reason),
      delta_ms: Number(deltaMs),
      position_ms: Number(positionMs),
      // Which track the jump belonged to. Reporting is deferred, so the song
      // may have moved on before this is sent.
      track_key: typeof trackKey === 'string' ? trackKey : null,
      fields: coerceDiagnosticFields(fields),
    }),
});
