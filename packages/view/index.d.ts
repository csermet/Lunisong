import type { HostBridge, LyricsView, LyricsViewOptions } from '@lunisong/core/host';

export declare function createLyricsView(
  root: HTMLElement,
  host: HostBridge,
  options?: LyricsViewOptions,
): LyricsView;

export declare const EDGE_FADE_PX = 96;
