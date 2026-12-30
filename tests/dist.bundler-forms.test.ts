import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { SourceMap, type SourceMapPayload, type SourceMapping } from 'node:module';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { missingDist } from './helpers/missingDist';

/**
 * Two expressions in the built modules that the bundlers of the apps that
 * install the library read by their form, not by what they do. Vite's
 * library build writes both in a form some of them misread, so the
 * `bundler-forms` plugin in `vite.config.ts` checks and rewrites its output:
 *
 * - The library's worker. Next.js, Nuxt, Vite, webpack and Rspack emit the
 *   file, and point the page at it, for
 *   `new Worker(new URL('./…', import.meta.url), { type: 'module' })`. With
 *   one `new URL()` inside another, Next.js asks for the worker at a
 *   `file:///` address; without the leading `./`, an `assets` alias of the
 *   app, which every Nuxt app has, takes the path.
 * - `const { X } = await import('./x.js').then(…)`. Vite 6 and older read
 *   the names off the module, not off what `.then` returns, and the panel
 *   behind the import never opens.
 *
 * `.github/workflows/ci.yml` builds and opens such apps (the `apps` job).
 *
 * Like the api-surface tests that read `dist/`, this skips until
 * `npm run build` has run, and fails in CI without a build.
 */

const DIST = resolve(__dirname, '..', 'dist');

const parse = (source: string): ts.SourceFile =>
  ts.createSourceFile('chunk.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

function nodesOf<T extends ts.Node>(source: string, is: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  const visit = (node: ts.Node): void => {
    if (is(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(parse(source));
  return found;
}

/** The text of each `new Worker(…)` whose script is not a plain variable. */
const workersOf = (source: string): string[] =>
  nodesOf(source, ts.isNewExpression)
    .filter((node) => node.expression.getText() === 'Worker')
    .filter((node) => !/^[\w$.#]+$/.test(node.arguments?.[0]?.getText() ?? ''))
    .map((node) => node.getText().replace(/\s+/g, ' '));

/** Whether `node` is `await import(…)`, or that with calls such as `.then(…)` after it. */
function awaitsImport(node: ts.Expression | undefined): boolean {
  if (!node || !ts.isAwaitExpression(node)) return false;
  let at: ts.Node = node.expression;
  while (ts.isCallExpression(at) && at.expression.kind !== ts.SyntaxKind.ImportKeyword) {
    if (!ts.isPropertyAccessExpression(at.expression)) return false;
    at = at.expression.expression;
  }
  return ts.isCallExpression(at);
}

/** The text of each `{ … } = await import(…)`. */
const destructuredImportsOf = (source: string): string[] =>
  nodesOf(source, ts.isVariableDeclaration)
    .filter((node) => ts.isObjectBindingPattern(node.name) && awaitsImport(node.initializer))
    .map((node) => node.getText());

describe('the forms this test looks for', () => {
  it('finds each worker started from a URL written out, and no other', () => {
    expect(
      workersOf(`
        new Worker(this.workerUrl, { type: 'module' });
        new Worker(new URL(new URL("assets/w.js", import.meta.url).href, "" + import.meta.url));
        const text = 'new Worker("./x.js")';
      `),
    ).toEqual([
      'new Worker(new URL(new URL("assets/w.js", import.meta.url).href, "" + import.meta.url))',
    ]);
  });

  it('finds an awaited import taken apart in the same statement', () => {
    expect(
      destructuredImportsOf(`
        async () => {
          let { A: e } = await import("./a.js").then((e) => e.n);
          const { B } = await import("./b.js");
          const c = await import("./c.js").then((e) => e.n), { C } = c;
          const { D } = await other(import("./d.js"));
        };
      `),
    ).toEqual([
      '{ A: e } = await import("./a.js").then((e) => e.n)',
      '{ B } = await import("./b.js")',
    ]);
  });
});

describe('the built modules read as every supported bundler expects', () => {
  if (!existsSync(join(DIST, 'data-table.js'))) {
    missingDist('bundler-forms audit');
    return;
  }

  const modules = readdirSync(DIST).filter((name) => name.endsWith('.js') && name !== 'worker.js');
  const sources = modules.map((name) => ({ name, source: readFileSync(join(DIST, name), 'utf8') }));

  it('starts the worker from one `new URL("./…", import.meta.url)`', () => {
    const workers = sources.flatMap(({ source }) => workersOf(source));
    const [worker] = readdirSync(join(DIST, 'assets')).filter((name) =>
      /^worker-[\w-]+\.js$/.test(name),
    );
    expect(workers).toEqual([
      `new Worker(new URL("./assets/${worker}", import.meta.url), { type: "module" })`,
    ]);
  });

  it('takes no awaited import apart in the statement that awaits it', () => {
    const found = sources.flatMap(({ name, source }) =>
      destructuredImportsOf(source).map((text) => `${name}: ${text}`),
    );
    expect(found).toEqual([]);
  });

  it('keeps the lines after the worker where the source map says they are', () => {
    const text = "Failed to construct the library's worker";
    const { name, source } = sources.find((module) => module.source.includes(text))!;
    const lines = source.split('\n');
    const line = lines.findIndex((l) => l.includes(text));
    const map = new SourceMap(
      JSON.parse(readFileSync(join(DIST, `${name}.map`), 'utf8')) as SourceMapPayload,
    );
    const at = map.findEntry(line, lines[line]!.indexOf(text)) as SourceMapping;
    expect(at.originalSource).toMatch(/src\/data\/WorkerBridge\.ts$/);
    const original = readFileSync(join(DIST, at.originalSource), 'utf8').split('\n');
    expect(original[at.originalLine]).toContain(text);
  });
});
