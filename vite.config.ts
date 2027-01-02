import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'path';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { stripCss } from './scripts/strip-css.mjs';

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as {
  version: string;
};

/**
 * Plugin to concatenate CSS module files into a single dist/data-table.css,
 * without their comments (`scripts/strip-css.mjs`).
 *
 * Source modules live in src/styles/ with numeric-prefixed filenames
 * (01-*.css, 02-*.css, …) so lexicographic sort == cascade order.
 * The developer-facing src/styles/index.css manifest is skipped (it uses
 * runtime @import, which the demo app relies on during dev).
 */
function buildStylesPlugin(): Plugin {
  return {
    name: 'build-styles',
    writeBundle() {
      const srcDir = resolve(__dirname, 'src/styles');
      const distPath = resolve(__dirname, 'dist/data-table.css');
      const distDir = resolve(__dirname, 'dist');
      if (!existsSync(distDir)) {
        mkdirSync(distDir, { recursive: true });
      }

      const files = readdirSync(srcDir)
        .filter((f) => /^\d\d-.+\.css$/.test(f))
        .sort();

      const combined = files.map((f) => readFileSync(resolve(srcDir, f), 'utf8')).join('\n');

      writeFileSync(distPath, stripCss(combined), 'utf8');
      console.log(`✓ Concatenated ${files.length} CSS modules → dist/data-table.css`);
    },
  };
}

/**
 * The panels the table loads with `import()` that `src/advanced.ts` also
 * exports, and so imports up front: the shared-chunk group below leaves them
 * out, so each stays a chunk of its own, loaded when it first opens.
 */
const LAZY_PANELS =
  /[\\/]src[\\/](?:sql-editor[\\/]|derived[\\/]DerivedColumn(?:EditPanel|Modal)\.ts$|filters[\\/](?:SQLFilterModal|FilterPresetPanel)\.ts$)/;

/** The modules that name the SQL editor's chunk. */
const SQL_EDITOR =
  /[\\/]src[\\/]sql-editor[\\/](?:CodeMirrorExpressionEditor|ExpressionCheck)\.ts$/;

/**
 * Plugin to emit a one-line type-stub at dist/styles.d.ts so that
 * `import '@jeyabbalas/data-table/styles'` typechecks under strict TS
 * (TS2882 otherwise — bare CSS exports have no type declaration).
 */
function emitStylesTypeStubPlugin(): Plugin {
  return {
    name: 'emit-styles-dts',
    writeBundle() {
      const distDir = resolve(__dirname, 'dist');
      if (!existsSync(distDir)) {
        mkdirSync(distDir, { recursive: true });
      }
      writeFileSync(
        resolve(distDir, 'styles.d.ts'),
        '// Side-effect import — bundles the prebuilt CSS at "./data-table.css".\nexport {};\n',
        'utf8',
      );
    },
  };
}

/**
 * Vite's library build writes the library's worker as
 *
 *     new Worker(new URL(new URL("assets/worker-X.js", import.meta.url).href,
 *       "" + import.meta.url), { type: "module" })
 *
 * which a browser follows, and which several bundlers of the apps that
 * install the library do not (see `bundlerFormsPlugin`).
 */
const VITE_WORKER =
  /new Worker\(new URL\(\s*(?:\/\*[^*]*\*\/\s*)?new URL\("(assets\/worker-[\w-]+\.js)", import\.meta\.url\)\.href,\s*"" \+ import\.meta\.url\s*\), \{ type: "module" \}\)/g;

/** `{ X } = await import(…)`, by which Vite 6 and older misread the import. */
const DESTRUCTURED_IMPORT = /\}\s*=\s*await\s+import\([^)]*\)/;

/**
 * Plugin to put the built modules in the form that the bundlers of the apps
 * that install the library expect. Fails the build when it cannot, rather
 * than let a new Vite or rolldown bring either problem back unseen.
 *
 * - It writes the worker as `new Worker(new URL("./assets/worker-X.js",
 *   import.meta.url), { type: "module" })`, the form Next.js, Nuxt, Vite,
 *   webpack and Rspack all emit the file for. The `./` is part of it: Nuxt
 *   has an alias named `assets`, which would take the path without it.
 * - It refuses a `{ X } = await import(…)`. Vite 6 and older take the names
 *   of such a statement for the module's exports, whatever comes after the
 *   import, so with rolldown's `.then((e) => e.n)` there X is undefined.
 *
 * `tests/dist.bundler-forms.test.ts` checks both in `dist/`.
 */
function bundlerFormsPlugin(): Plugin {
  return {
    name: 'bundler-forms',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        let workers = 0;
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue;
          const code = chunk.code.replace(VITE_WORKER, (found, file: string) => {
            workers += 1;
            // As many lines as before, so the source map still fits.
            const lines = '\n'.repeat(found.split('\n').length - 1);
            return `new Worker(new URL("./${file}", import.meta.url), { type: "module" })${lines}`;
          });
          if (code !== chunk.code) chunk.code = code;
          const misread = DESTRUCTURED_IMPORT.exec(code);
          if (misread) {
            this.error(
              `${chunk.fileName} has \`${misread[0]}\`, which Vite 6 and older misread. ` +
                'Await the import in one statement, and take its exports in another that ' +
                'the bundler does not join to it, as `TableContainer.loadPanel` does.',
            );
          }
        }
        if (workers !== 1) {
          this.error(
            `Found ${workers} library workers to rewrite, not 1: Vite has changed how it ` +
              'writes `new Worker(new URL(…))`. Bring VITE_WORKER in vite.config.ts up to date.',
          );
        }
      },
    },
  };
}

/**
 * Plugin to write the library's worker a second time, as dist/worker.js,
 * which package.json exports as `@jeyabbalas/data-table/worker`. The name of
 * dist/assets/worker-<hash>.js changes with its code, and an export needs one
 * that does not. The copy goes without the comment that names a source map,
 * which would point beside it, where there is none.
 */
function workerCopyPlugin(): Plugin {
  return {
    name: 'worker-copy',
    writeBundle() {
      const assets = resolve(__dirname, 'dist/assets');
      const workers = readdirSync(assets).filter((f) => /^worker-[\w-]+\.js$/.test(f));
      if (workers.length !== 1) {
        this.error(`dist/assets has ${workers.length} worker-*.js files, not 1`);
      }
      const code = readFileSync(resolve(assets, workers[0]!), 'utf8');
      writeFileSync(
        resolve(__dirname, 'dist/worker.js'),
        code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'),
        'utf8',
      );
    },
  };
}

export default defineConfig({
  plugins: [
    buildStylesPlugin(),
    emitStylesTypeStubPlugin(),
    bundlerFormsPlugin(),
    workerCopyPlugin(),
  ],
  // Asset URLs (used by `new Worker(new URL(...), import.meta.url)` rewrites)
  // must be relative so they resolve correctly from the bundle's installed
  // location in `node_modules/@jeyabbalas/data-table/dist/`. The default `/`
  // produced absolute paths that 404'd at the consumer's site root.
  base: './',
  define: {
    __DT_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    lib: {
      // Two entry points (ESM only — the library is browser-only and the
      // worker bundle is itself an ES module, so a CJS wrapper can't load
      // it as `{ type: 'module' }` even with Terser fixes).
      //   `.`         → dist/data-table.js
      //   `./advanced` → dist/advanced.js
      // package.json's `exports` field advertises which ones are public.
      entry: {
        'data-table': resolve(__dirname, 'src/index.ts'),
        advanced: resolve(__dirname, 'src/advanced.ts'),
      },
      name: 'DataTable',
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ['es'],
    },
    rollupOptions: {
      // Externalize peer dependencies — consumers install them once in their app
      // so they are not double-bundled.
      external: [/^@codemirror\//, /^@lezer\//, /^@duckdb\/duckdb-wasm/],
      output: {
        // No UMD build, so no globals mapping needed.
        //
        // One chunk for the modules both entries load up front: the table's
        // header, body, charts and type parser. Left to itself, rolldown
        // moves the modules the table shares with two or more lazy chunks
        // (the type parser, `FilterSQL`, `errors`, which the value inspector
        // and the extract-expression chunk import too) into a chunk of their
        // own. A page then loads one more file, ~1.1 kB more brotli, which
        // no `.size-limit.cjs` budget measures. The group keeps the name
        // rolldown gives the shared chunk, which the budget matches. A module
        // only one entry loads stays in that entry; the panels `/advanced`
        // exports, which the table loads lazily, stay chunks of their own.
        codeSplitting: {
          groups: [
            {
              name: 'VisualizationRegistry',
              tags: ['$initial'],
              minShareCount: 2,
              test: (id: string) => !LAZY_PANELS.test(id),
            },
            // The SQL editor and the Validate button that goes with it, which
            // the same three panels load. Rolldown would name their chunk after
            // either, and the budget looks for this name.
            { name: 'CodeMirrorExpressionEditor', test: SQL_EDITOR },
          ],
        },
      },
    },
    sourcemap: true,
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  worker: {
    format: 'es',
  },
});
