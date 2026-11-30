/* AUTO-GENERATED from timing-report.v1.schema.json — do not edit. Run "pnpm codegen". */

/**
 * A listener's complaint, posted by the overlay when a key says the line on screen came EARLY or LATE, or that the lyrics are WRONG (POST /v1/reports/timing, the read key's auth, 30 a minute per key; 201 {id}, the same id for a retry of the same press: same key, source, kind and pressed_at). Stored as it came; it never changes a document by itself: an operator reads the reports and writes a per-song timing patch (song_overrides.timing_patch) or pins another lyrics record.
 */
export interface LunisongTimingReportV1 {
  source: {
    type: "youtube" | "plex" | "upload";
    id: string;
  };
  /**
   * early: the line came before the voice; late: after it (material for a timing patch). wrong_lyrics: this is not this song's text, or a section is not sung (material for the override's lyrics-record pin, never for a timing patch; line_index / word_index may be null).
   */
  kind: "early" | "late" | "wrong_lyrics";
  /**
   * The raw TRACK position at the key press: the overlay's display lead (its hidden base lead included) and the user's offset already removed; the server never adds or removes a lead again.
   */
  position_ms: number;
  /**
   * The line on screen, null when none: an index into the server document's lines when document.origin is server; when it is lrclib, an index into the overlay's own parse of the lrclib sheet (NOT a server document index).
   */
  line_index: number | null;
  /**
   * The lit word within that line, null when none.
   */
  word_index: number | null;
  document: {
    etag: string | null;
    pipeline_version: string | null;
    sync: "word" | "line" | null;
    /**
     * server: a processed document; lrclib: the overlay's own lrclib fallback.
     */
    origin: "server" | "lrclib";
  };
  client: {
    version: string;
    /**
     * The user's timing offset in force (already removed from position_ms).
     */
    offset_ms: number;
    effect_level: string;
  };
  /**
   * When the key was pressed (the client's clock, with its offset). The API refuses a time before 2020-01-01 or more than a day after its own clock (JSON Schema cannot state a date's range).
   */
  pressed_at: string;
}
