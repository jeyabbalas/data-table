#!/usr/bin/env node
/**
 * check-dts.mjs
 *
 * Type-checks the declarations the build emits (`dist/**\/*.d.ts`), which
 * `tsc --noEmit` over `src/` never sees. They can differ: the build emits
 * with `stripInternal`, which drops whatever an `@internal` tag is attached
 * to, and a tag in a file's opening comment is attached to the file's first
 * statement, usually an import. `LazyVizController.d.ts` shipped without its
 * `ColumnSchema` import that way. Exits non-zero on any error in `dist/`, so
 * the build fails.
 *
 * It checks them twice, as an app that resolves modules like a bundler reads
 * them and as one with `nodenext` does, the setting of a new `tsconfig.json`.
 * `nodenext` finds no relative import without an extension, and an app, which
 * compiles with `skipLibCheck`, is told nothing: whatever the import names is
 * `any`, and every call compiles. So a file of an app's (`CONSUMER`) is
 * checked with them, whose wrong calls must not compile.
 *
 * Errors inside dependencies' declarations are not reported: consumers
 * compile with `skipLibCheck` or have those packages' own types installed,
 * and `@duckdb/duckdb-wasm`'s need `@types/emscripten`, which this package
 * does not depend on.
 *
 * Usage (after `tsc -p tsconfig.build.json`):
 *   node scripts/check-dts.mjs
 */

import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distDir = join(__dirname, '..', 'dist');
/** Printed at most, for each way of resolving modules. */
const MAX_ERRORS = 20;

function declarationFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...declarationFiles(path));
    else if (entry.name.endsWith('.d.ts')) files.push(path);
  }
  return files;
}

const files = existsSync(distDir) ? declarationFiles(distDir) : [];
if (files.length === 0) {
  console.error(`check-dts: no declarations under ${distDir}; build them first.`);
  process.exit(1);
}

/** Read from the package's root, so that its own name finds its `exports`. */
const CONSUMER = join(distDir, '..', '__check-dts-consumer.ts');
const CONSUMER_SOURCE = `
import { createDataTable, QueryError, type Filter } from '@jeyabbalas/data-table';
import { BaseVisualization, FilterPresetPanel, isNestedType } from '@jeyabbalas/data-table/advanced';
import '@jeyabbalas/data-table/styles';

declare const container: HTMLElement;
const table = await createDataTable({ container, source: 'x.csv', presets: { allowRawSQL: true } });
table.on('filterChange', ({ filteredRowCount }) => filteredRowCount.toFixed());
const filter: Filter = { type: 'point', column: 'a', value: 1 };
table.actions.addFilter(filter);
const total: number = table.state.totalRows.get();
isNestedType('nested') satisfies boolean;

// @ts-expect-error: not an element
createDataTable({ container: 42 });
// @ts-expect-error: no such method
table.noSuchMethod();
// @ts-expect-error: no such filter type
table.actions.addFilter({ type: 'nope' });
// @ts-expect-error: a message is a string
new QueryError(1);
// @ts-expect-error: abstract
new BaseVisualization();
// @ts-expect-error: takes a manager, a state and actions
new FilterPresetPanel(total);
// @ts-expect-error: takes a data type
isNestedType(total);
`;

const MODES = {
  bundler: { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler },
  nodenext: { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext },
};

// Compare with TypeScript's own spelling of the path, forward slashes. A
// diagnostic with no file (a bad option, a missing lib) is kept: it means
// nothing was checked as intended.
const spelled = (path) => ts.sys.resolvePath(path).replace(/\\/g, '/');
const distPrefix = spelled(distDir) + '/';
const consumer = spelled(CONSUMER);

/** The errors in `dist/`, and those of the app's file, with modules resolved as `mode` does. */
function check(mode) {
  const options = {
    ...mode,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  const isConsumer = (path) => spelled(path) === consumer;
  host.fileExists = (path) => isConsumer(path) || fileExists(path);
  host.readFile = (path) => (isConsumer(path) ? CONSUMER_SOURCE : readFile(path));
  host.getSourceFile = (path, languageVersion, ...rest) =>
    isConsumer(path)
      ? ts.createSourceFile(path, CONSUMER_SOURCE, languageVersion)
      : getSourceFile(path, languageVersion, ...rest);

  const program = ts.createProgram([...files, CONSUMER], options, host);
  return ts.getPreEmitDiagnostics(program).filter((d) => {
    const file = d.file?.fileName.replace(/\\/g, '/');
    return file === undefined || file === consumer || file.startsWith(distPrefix);
  });
}

let failed = false;
for (const [name, mode] of Object.entries(MODES)) {
  const errors = check(mode);
  if (errors.length === 0) continue;
  failed = true;
  const host = {
    getCanonicalFileName: (f) => f,
    getCurrentDirectory: () => process.cwd(),
    getNewLine: () => '\n',
  };
  console.error(ts.formatDiagnostics(errors.slice(0, MAX_ERRORS), host));
  console.error(`check-dts: ${errors.length} error(s) in the emitted declarations under ${name}.`);
}
if (failed) process.exit(1);
console.log(
  `check-dts: ${files.length} declaration files type-check under ${Object.keys(MODES).join(' and ')}.`,
);
