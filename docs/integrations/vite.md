# Vite

Vite is the library's canonical bundler — it's used for development, the
demo app, and every runnable example. You'll get the smoothest experience
with Vite. This guide covers the defaults, the options you might need to
tweak, and how to configure Vite for strict-CSP / self-hosted WASM.

## Setup

```ts
// src/main.ts
import { createDataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

const table = await createDataTable({
  container: document.getElementById('my-table')!,
  source: '/data/trips.csv',
});
```

With Vite 8 that is all: it emits the library's Web Worker by itself, in
`vite dev` and in `vite build`. Vite 5, 6 and 7 need one setting for
`vite dev`, in the next section.

`#my-table` is your markup, not the library's, and it needs a bounded
height: the table virtualizes against the container's measured height, and
an unbounded one silently defeats virtualization. See
[Sizing the container](../../README.md#sizing-the-container).

## Vite 5, 6 and 7: leave the library out of pre-bundling

```ts
// vite.config.ts
import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    exclude: ['@jeyabbalas/data-table'],
  },
});
```

Without it, `vite dev` cannot start the table: `createDataTable()` rejects
with a `WorkerInitError` coded `WORKER_CRASHED`, "The worker script failed to
load". These versions pre-bundle each dependency into
`node_modules/.vite/deps/`, and the library then looks for its worker file
there, where it is not.

`vite build` does not pre-bundle, so the setting is for `vite dev` only.
Vite 8 does not need it, and it does no harm there. Excluding
`@duckdb/duckdb-wasm` instead does not help: the library does not import it.

## Serving static assets

Place fixtures under `public/`:

```
public/
  data/
    trips.csv
```

Reference them with absolute URLs (`/data/trips.csv`).

## Self-hosted WASM (offline / strict CSP)

For deployments that can't reach jsDelivr:

1. **Pin `@duckdb/duckdb-wasm` exactly** to the version the library is built
   with, and copy its files into `public/duckdb/`, which Vite serves at
   `/duckdb/`:

   ```sh
   npm install --save-exact @duckdb/duckdb-wasm@1.33.1-dev57.0
   mkdir -p public/duckdb
   for file in duckdb-browser-eh.worker.js duckdb-eh.wasm \
               duckdb-browser-mvp.worker.js duckdb-mvp.wasm; do
     cp "node_modules/@duckdb/duckdb-wasm/dist/$file" public/duckdb/
   done
   ```

2. **Pass the bundles** to `createDataTable`. Relative URLs resolve against
   the page:

   ```ts
   const duckdbBundles = {
     mvp: {
       mainModule: '/duckdb/duckdb-mvp.wasm',
       mainWorker: '/duckdb/duckdb-browser-mvp.worker.js',
     },
     eh: {
       mainModule: '/duckdb/duckdb-eh.wasm',
       mainWorker: '/duckdb/duckdb-browser-eh.worker.js',
     },
   };

   await createDataTable({
     container,
     source,
     bridgeOptions: { duckdbBundles },
   });
   ```

3. **Mirror DuckDB's extensions**, `icu` (every load needs it), `parquet`
   and `json`, under `public/duckdb-ext/`, and point DuckDB at them with
   `custom_extension_repository` before anything loads. See
   [CSP and offline → DuckDB's extensions](../guides/csp-and-offline.md#duckdbs-extensions).

4. **Send one policy with every response**, the worker scripts' too:

   ```
   default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'
   ```

   `'wasm-unsafe-eval'` lets DuckDB compile its `.wasm`, and `blob:` lets it
   start its worker. Size the table's container in a stylesheet: the policy
   drops `style` attributes.

See [CSP and offline](../guides/csp-and-offline.md) for the reasoning.

## Peer dependencies

The library declares optional peer deps on CodeMirror packages and a
required peer dep on `@duckdb/duckdb-wasm`. Install them in your app:

```sh
npm install @jeyabbalas/data-table \
  @duckdb/duckdb-wasm \
  @codemirror/autocomplete @codemirror/commands @codemirror/lang-sql \
  @codemirror/language @codemirror/state @codemirror/view @lezer/highlight
```

The CodeMirror packages are for the SQL editors. To leave them out, turn off
both features that open one, `expressionFilter: false` and
`derivedColumns: false`, and mark the packages external, or the build fails:

```ts
// vite.config.ts
import { defineConfig } from 'vite';

export default defineConfig({
  build: { rollupOptions: { external: [/^@codemirror\//, /^@lezer\//] } },
});
```

A custom `editorFactory` does not replace the packages. See
[Skipping CodeMirror](../../README.md#skipping-codemirror).

If you serve DuckDB-WASM's files yourself, install `@duckdb/duckdb-wasm`
at exactly `1.33.1-dev57.0` (`--save-exact`), as above.

## Production build

```sh
vite build
```

Nothing special. The library ships as ESM; Vite's tree-shaker strips
unused modules.

If you import from `/advanced`, Vite includes those symbols; otherwise
they're dropped.

```ts
// Root entry — the facade plus the type-safe public surface
// (VisualizationRegistry, FilterPresetManager, SessionStore, etc.):
import { createDataTable, VisualizationRegistry } from '@jeyabbalas/data-table';

// /advanced — lower-level primitives (BaseVisualization, StateActions,
// UndoManager, table/filter UI components, export helpers):
import { BaseVisualization } from '@jeyabbalas/data-table/advanced';
```

## TypeScript config

The library ships `.d.ts` files; no extra TypeScript setup needed. They work
under `"moduleResolution": "bundler"`, as below, and from 0.11 under `node16`
and `nodenext`, where every type of the library was `any` before. If
you're using strict mode (recommended), the type-safety for
discriminated filter types and event payloads becomes more valuable.

```json
// tsconfig.json excerpt
{
  "compilerOptions": {
    "strict": true,
    "moduleResolution": "bundler",
    "target": "ES2022",
    "module": "ESNext"
  }
}
```

## HMR

Vite's Hot Module Replacement doesn't understand the library's DOM
structure — editing your application code HMR-reloads the table, which
re-runs `createDataTable()`. The library destroys cleanly; HMR
just feels like a full remount.

## Gotchas

- **Forgetting `import '@jeyabbalas/data-table/styles'`.** The table mounts but has no colors or layout. The library emits a `STYLESHEET_MISSING` warning to the console.
- **Linking dev dependencies into published packages.** If you're building a library _on top of_ `@jeyabbalas/data-table`, don't list it as a direct dep — the consumer app should install it. Mark it as a peer dep.
- **`build.rollupOptions.external`.** Don't externalize `@jeyabbalas/data-table` unless you're intentionally doing CDN-driven delivery. Vite doesn't handle WASM well in externalized packages.
- **Worker fetch fails only in production.** If dev works but the built app can't find the worker, check that `vite build` emits worker chunks next to the main bundle. The default is `dist/assets/worker-*.js`.

## Related

- CSP / offline: [CSP and offline guide](../guides/csp-and-offline.md)
- Webpack: [Webpack integration](./webpack.md) (differences in worker / WASM handling)
- Rollup, esbuild and Bun: [their integration](./rollup-esbuild-bun.md) (copying the worker)
- CDN: [CDN integration](./cdn.md) (no-build delivery)
