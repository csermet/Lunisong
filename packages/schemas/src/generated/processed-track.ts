/* AUTO-GENERATED from processed-track.v1.schema.json — do not edit. Run "pnpm codegen". */

export type Ms = number;
export type Color = string;

export interface LunisongProcessedTrackV1 {
  schema_version: 1;
  pipeline_version: string;
  generated_at: string;
  track: {
    source: {
      type: "youtube" | "plex" | "upload";
      id: string;
    };
    title: string;
    artist: string;
    album?: string;
    duration_ms: Ms;
    canonical_group?: string;
  };
  sync: "word" | "line";
  alignment: {
    method: string;
    lyrics_source?: string;
    lyrics_source_id?: number;
    vocals_separated?: boolean;
    quality_score: number;
    quality_basis?: "ctc-probs" | "anchors" | "probs+anchors" | "line-anchors" | "human";
    speed_factor?: number;
    qa?: {
      flagged: number;
      density_dropped: number;
      adlib_shifted: number;
      adlib_rederived: number;
      offset_ms: number;
      trimmed_ends: number;
      nudged?: number;
      response_shifted?: number;
      uncertain?: number;
      markers?: {
        stamp: number;
        floor: number;
        next: number;
        previous: number;
        stampless: number;
      };
      patched?: {
        offset_ms: number;
        lines_shifted: number;
        lines_wordless: number;
        clamped: number;
        dropped: number;
      };
    };
  };
  lines: {
    start_ms: Ms;
    end_ms: Ms;
    text: string;
    score?: number;
    adlib?: boolean;
    words_derived?: boolean;
    uncertain?: boolean;
    /**
     * @minItems 1
     */
    words?: [
      {
        start_ms: Ms;
        end_ms: Ms;
        text: string;
      },
      ...{
        start_ms: Ms;
        end_ms: Ms;
        text: string;
      }[]
    ];
  }[];
  beats?: {
    bpm: number;
    confidence?: number;
    times_ms: Ms[];
    downbeat_indices?: number[];
  };
  palette?: {
    source?: "album_art" | "default";
    primary?: Color;
    secondary?: Color;
    background?: Color;
    text?: Color;
    accent?: Color;
  };
  fx?: {
    lexicon: string;
    engine: string;
    select?: string;
    words?: {
      line: number;
      word: number;
      tag: string;
      intensity: number;
    }[];
    lines?: {
      line: number;
      tag: string;
    }[];
  };
  energy?: {
    rate_hz: number;
    values: number[];
  };
  sections?: {
    type: string;
    start_ms: Ms;
    end_ms: Ms;
  }[];
}
