#!/usr/bin/env node
/**
 * dts-extensions.mjs
 *
 * Writes the extension into every relative import of the declarations the
 * build emits: `from './core/types'` becomes `from './core/types.js'`.
 * `src/` leaves them out, as its bundler lets it, and `tsc` copies them as
 * they are. An app under TypeScript's `node16` or `nodenext` resolution finds
 * no such import, and each type it names is `any` there, without an error.
 * With the extension, every way of resolving modules finds the `.d.ts` file.
 *
 * Usage (after `tsc -p tsconfig.build.json`, before `check-dts.mjs`, which
 * checks what comes of it):
 *   node scripts/dts-extensions.mjs
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const options = { moduleResolution: ts.ModuleResolutionKind.Bundler };

/** The text of `path` with an extension on each relative import, as the bundler's resolution finds it. */
function withExtensions(path) {
  const text = readFileSync(path, 'utf8');
  let result = '';
  let written = 0;
  // Imports, exports and `import('…')` types; a comment that shows one is none.
  for (const { fileName: specifier, pos, end } of ts.preProcessFile(text).importedFiles) {
    if (!specifier.startsWith('.')) continue;
    const { resolvedModule } = ts.resolveModuleName(specifier, path, options, ts.sys);
    if (!resolvedModule) throw new Error(`${relative(distDir, path)}: cannot find '${specifier}'`);
    const file = resolvedModule.resolvedFileName;
    if (!file.endsWith('.d.ts')) continue;
    const target = relative(dirname(path), file)
      .split(sep)
      .join('/')
      .replace(/\.d\.ts$/, '.js');
    // `pos` and `end` are the specifier's, within its quotes or with them.
    const at = text.indexOf(specifier, pos);
    if (at < 0 || at > end) throw new Error(`${relative(distDir, path)}: lost '${specifier}'`);
    result += text.slice(written, at) + (target.startsWith('.') ? target : `./${target}`);
    written = at + specifier.length;
  }
  return { text, result: result + text.slice(written) };
}

let changed = 0;
for (const entry of readdirSync(distDir, { recursive: true })) {
  if (!entry.endsWith('.d.ts')) continue;
  const path = join(distDir, entry);
  const { text, result } = withExtensions(path);
  if (result === text) continue;
  writeFileSync(path, result);
  changed++;
}
console.log(`dts-extensions: wrote the imports of ${changed} declaration files with extensions.`);
