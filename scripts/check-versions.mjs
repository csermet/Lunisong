// Version-lockstep guard. The bindings below were previously enforced only by
// comments ("Bump IN LOCKSTEP") — this makes drift a CI failure:
//   1. overlay package.json version == shared/version.ts LUNISONG_VERSION
//   2. extension manifest.json version == extension package.json version
//   3. version.ts EXPECTED_EXTENSION == "lunisong-extension/<extension version>"
//   4. server pyproject.toml == __init__.py __version__ == uv.lock (drift
//      actually happened: ec446e1 "uv.lock version sync")
//   5. version.py PIPELINE_MAJOR == major(PIPELINE_VERSION)
// 4 and 5 live in check-versions-server.mjs, which only the private repository has (the
// public client repository has no server).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const json = (p) => JSON.parse(read(p));

const overlayPkg = json('apps/overlay/package.json').version;
const extPkg = json('apps/extension/package.json').version;
const extManifest = json('apps/extension/manifest.json').version;
const versionTs = read('apps/overlay/src/shared/version.ts');

const lunisongVersion = versionTs.match(/LUNISONG_VERSION = '([^']+)'/)?.[1];
const expectedExt = versionTs.match(/EXPECTED_EXTENSION = '([^']+)'/)?.[1];

const failures = [];
if (lunisongVersion !== overlayPkg) {
  failures.push(`LUNISONG_VERSION ${lunisongVersion} != overlay package.json ${overlayPkg}`);
}
if (extManifest !== extPkg) {
  failures.push(`extension manifest.json ${extManifest} != package.json ${extPkg}`);
}
if (expectedExt !== `lunisong-extension/${extManifest}`) {
  failures.push(
    `EXPECTED_EXTENSION ${expectedExt} != lunisong-extension/${extManifest} — bump it ` +
      'after testing the overlay against the new extension build',
  );
}

let server = '';
const serverCheck = join(here, 'check-versions-server.mjs');
if (existsSync(serverCheck)) {
  const { checkServer } = await import(serverCheck);
  const result = checkServer(root);
  failures.push(...result.failures);
  server = `, ${result.summary}`;
}

if (failures.length > 0) {
  console.error('version lockstep broken:\n  ' + failures.join('\n  '));
  process.exit(1);
}
console.log(
  `versions in lockstep: overlay ${overlayPkg}, extension ${extManifest}, expects ${expectedExt}` +
    server,
);
