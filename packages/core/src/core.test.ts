/**
 * The package's two promises:
 *  - it runs on any host (the Electron main process, the view in a browser
 *    page, a WebView later): no runtime import leaves the package, and only
 *    the contracts may be named, type-only (erased from every bundle);
 *  - the clock_stats field names are exactly the server's allowlist.
 */
import { describe, expect, it } from 'vitest';
// The server's allowlist, as the clients read it (the server pins this file to its contract).
import telemetryFields from '../../schemas/telemetry-fields.json?raw';
import { CLOCK_STATS_FIELDS } from './clock-stats-fields.js';

const SOURCES = import.meta.glob<string>(['./*.ts', '!./*.test.ts', '!./*.d.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

const TYPE_ONLY_ALLOWED = new Set(['@lunisong/protocol', '@lunisong/schemas']);

/** Every import or re-export of a module: its specifier and whether it is type-only. */
export function importsOf(source: string): { specifier: string; typeOnly: boolean }[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const uses: { specifier: string; typeOnly: boolean }[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^'";]*?\s+from\s+['"]([^'"]+)['"]/gm)) {
    uses.push({ specifier: m[2] ?? '', typeOnly: Boolean(m[1]) });
  }
  for (const m of code.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) {
    uses.push({ specifier: m[1] ?? '', typeOnly: false });
  }
  for (const m of code.matchAll(/\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    uses.push({ specifier: m[1] ?? '', typeOnly: false });
  }
  return uses;
}

export function forbidden({ specifier, typeOnly }: { specifier: string; typeOnly: boolean }): boolean {
  if (specifier.startsWith('./')) return false;
  return !(typeOnly && TYPE_ONLY_ALLOWED.has(specifier));
}

describe('@lunisong/core imports nothing outside itself at runtime', () => {
  it('scans every module of the package', () => {
    for (const expected of ['./document.ts', './host.ts', './lyrics.ts', './effect-level.ts']) {
      expect(Object.keys(SOURCES), expected).toContain(expected);
    }
  });

  it('every import is relative, or a contract named type-only', () => {
    const offenders = Object.entries(SOURCES).flatMap(([file, source]) =>
      importsOf(source)
        .filter(forbidden)
        .map((u) => `${file}: '${u.specifier}'${u.typeOnly ? ' (type)' : ''}`),
    );
    expect(offenders).toEqual([]);
  });

  it('the scanner refuses what it must (so the check above has teeth)', () => {
    const sample = [
      "import { readFileSync } from 'node:fs';",
      "import type { Track } from '@lunisong/schemas';",
      "import { Track } from '@lunisong/schemas';",
      "export { a } from '@lunisong/view';",
      "import 'electron';",
      "const m = await import('pixi.js');",
      "import { x } from './local.js';",
    ].join('\n');
    expect(importsOf(sample).map((u) => [u.specifier, forbidden(u)])).toEqual([
      ['node:fs', true],
      ['@lunisong/schemas', false],
      ['@lunisong/schemas', true],
      ['@lunisong/view', true],
      ['./local.js', false],
      ['electron', true],
      ['pixi.js', true],
    ]);
  });
});

describe('CLOCK_STATS_FIELDS (telemetry kind clock_stats)', () => {
  it('names exactly the fields the server allows', () => {
    const kinds = JSON.parse(telemetryFields) as Record<string, string[]>;
    const server = new Set(kinds['clock_stats'] ?? []);
    expect(server.size).toBeGreaterThan(10);
    expect(new Set(CLOCK_STATS_FIELDS)).toEqual(server);
  });
});
