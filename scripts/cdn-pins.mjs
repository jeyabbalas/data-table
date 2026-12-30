#!/usr/bin/env node
/**
 * cdn-pins.mjs
 *
 * Writes the CodeMirror part of the import map in
 * docs/integrations/cdn.md: every CodeMirror and Lezer package the library
 * has as a peer, and all they import, at the versions of package-lock.json.
 * Then it puts the map's new hash in the guide's policy, which allows the
 * map by it. The library's own version in the guide is not its business: it
 * moves by hand, once a release is on npm.
 *
 * `tests/cdn-guide-import-map.test.ts` fails when the guide is behind, as it
 * is after every CodeMirror update.
 *
 * Usage:
 *   npm run cdn:pins
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GUIDE = 'docs/integrations/cdn.md';

/** `text` with the one match of `pattern` replaced by what `replace` returns. */
function replaceOnce(text, pattern, what, replace) {
  if (!pattern.test(text)) throw new Error(`${GUIDE} has no ${what}`);
  return text.replace(pattern, replace);
}

/**
 * The guide with its pins and its policy's hash brought up to date.
 *
 * @param {string} guide the text of docs/integrations/cdn.md
 * @param {{ peerDependencies: Record<string, string> }} pkg package.json
 * @param {{ packages: Record<string, { version?: string, dependencies?: Record<string, string> }> }} lock package-lock.json
 * @returns {string}
 */
export function withCurrentPins(guide, pkg, lock) {
  // A `*` build leaves its imports to the map, so the map needs them all.
  const names = new Set(
    Object.keys(pkg.peerDependencies).filter((name) => /^@(codemirror|lezer)\//.test(name)),
  );
  const locked = (name) => {
    const entry = lock.packages[`node_modules/${name}`];
    if (!entry?.version) throw new Error(`package-lock.json has no ${name}`);
    return entry;
  };
  for (const name of names) {
    for (const dependency of Object.keys(locked(name).dependencies ?? {})) names.add(dependency);
  }
  const pins = [...names]
    .sort()
    .map((name) => `"${name}": "https://esm.sh/*${name}@${locked(name).version}"`);

  let map = '';
  const pinned = replaceOnce(
    guide,
    /(<script type="importmap">)([\s\S]*?)(<\/script>)/,
    'import map',
    (_, open, text, close) => {
      map = replaceOnce(
        text,
        /( *)"[^"]+": "https:\/\/esm\.sh\/\*[^"]+"(?:,\s*"[^"]+": "https:\/\/esm\.sh\/\*[^"]+")*/,
        'esm.sh pins in its import map',
        (_pins, indent) => pins.map((pin) => indent + pin).join(',\n'),
      );
      return open + map + close;
    },
  );
  const hash = createHash('sha256').update(map).digest('base64');
  return replaceOnce(
    pinned,
    /(```http\nContent-Security-Policy:[^`]*?'sha256-)[A-Za-z0-9+/]{43}=/,
    "hash of the import map in its policy's script-src",
    (_, before) => before + hash,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const before = read(GUIDE);
  const after = withCurrentPins(
    before,
    JSON.parse(read('package.json')),
    JSON.parse(read('package-lock.json')),
  );
  if (after === before) {
    console.log(`${GUIDE} is up to date.`);
  } else {
    writeFileSync(join(root, GUIDE), after);
    console.log(`${GUIDE}: moved the CodeMirror pins, and the policy's hash.`);
  }
}
