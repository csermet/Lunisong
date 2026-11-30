/**
 * The telemetry kind `clock_stats`: its payload keys, exactly the server's
 * allowlist (packages/schemas/telemetry-fields.json, which the server pins to its
 * contract; a test reads it, so the two cannot drift). Flat, because the server drops nested
 * values.
 */
export const CLOCK_STATS_FIELDS = [
  'scope',
  'reports',
  'transport_p50_ms',
  'transport_p90_ms',
  'transport_p99_ms',
  'transport_max_ms',
  'transport_negative',
  'transport_over_cap',
  'deadband_n',
  'deadband_p50_ms',
  'deadband_p90_ms',
  'slew_n',
  'slew_p50_ms',
  'slew_p90_ms',
  'slew_max_ms',
  'snap_n',
  'snap_max_ms',
  'seek_n',
  'anchor_n',
] as const;

export type ClockStatsField = (typeof CLOCK_STATS_FIELDS)[number];
