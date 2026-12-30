# Nuxt 3 and 4

The library is browser-only. Nuxt's Universal Mode defaults to SSR, so
every table component must be client-only — either via the `<ClientOnly>`
component, a `.client.vue` suffix, or a plugin that runs in client mode.

Paths below are Nuxt 3's. Nuxt 4 keeps `app.vue`, `components/` and
`plugins/` in `app/`; `public/` and `scripts/` stay at the top.

## First: serve the library's worker

Nuxt does not serve the library's worker script where the library looks for
it. The app builds, and the table does not start: `createDataTable()` rejects
with a `WorkerInitError` coded `WORKER_CRASHED`. Nuxt 4's dev server is the
exception, so there the failure shows only in production. Serve a copy of the
script from `public/`, and tell the library its URL.

1. **Copy the script on every install.** Its file name changes with every
   release, and it belongs to its version of the library, so let a
   `postinstall` script look it up:

   ```js
   // scripts/copy-data-table-worker.mjs
   import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';

   const assets = new URL('./assets/', import.meta.resolve('@jeyabbalas/data-table'));
   const worker = readdirSync(assets).find((name) => /^worker-.*\.js$/.test(name));
   const publicDir = new URL('../public/', import.meta.url);

   mkdirSync(publicDir, { recursive: true });
   copyFileSync(new URL(worker, assets), new URL('dt-worker.js', publicDir));
   ```

   Add it to the `postinstall` that Nuxt's starter has:

   ```json
   {
     "scripts": {
       "postinstall": "nuxt prepare && node scripts/copy-data-table-worker.mjs"
     }
   }
   ```

   Run `npm install` once more to make the first copy, and add
   `public/dt-worker.js` to `.gitignore`. In a Dockerfile, copy `scripts/`
   before the install step.

2. **Pass the URL** in every `createDataTable()` call, as the examples below
   do: `bridgeOptions: { workerUrl: '/dt-worker.js' }`. With an
   `app.baseURL` in your Nuxt config, put it in front:
   `'/my-base/dt-worker.js'`. A `WorkerBridge` you create yourself takes the
   same option: `new WorkerBridge({ workerUrl: '/dt-worker.js' })`.

## Minimal example — `<ClientOnly>` wrapper

```vue
<!-- app.vue -->
<template>
  <div>
    <h1>Dashboard</h1>
    <ClientOnly>
      <DataTableView source="/data/trips.csv" />
      <template #fallback>
        <p>Loading table…</p>
      </template>
    </ClientOnly>
  </div>
</template>
```

```vue
<!-- components/DataTableView.vue -->
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

const props = defineProps<{ source: string }>();
const host = ref<HTMLElement | null>(null);
let table: DataTable | undefined;
let cancelled = false;

onMounted(async () => {
  if (!host.value) return;
  const { source } = props;
  const created = await createDataTable({
    container: host.value,
    source,
    bridgeOptions: { workerUrl: '/dt-worker.js' },
  });
  if (cancelled) {
    // The page was left while the table was loading.
    await created.destroy();
    return;
  }
  table = created;
  // `source` changed while the table was loading.
  if (props.source !== source) await created.loadData(props.source);
});

watch(
  () => props.source,
  async (next) => {
    if (table && !table.isDestroyed()) await table.loadData(next);
  },
);

onBeforeUnmount(async () => {
  cancelled = true;
  if (table && !table.isDestroyed()) await table.destroy();
});
</script>

<template>
  <div ref="host" style="height: 600px" />
</template>
```

The height on the host is a requirement, not styling. The table virtualizes
against the container's measured height and renders only the rows that fit;
an unbounded container silently defeats virtualization. See
[Sizing the container](../../README.md#sizing-the-container).

The `cancelled` flag is for a visitor who leaves the page while the table
loads: `table` is not set yet when `onBeforeUnmount` runs, and without the
flag the table and its two workers would run until the tab closes. See
[Vue → Why the `cancelled` flag](./vue.md#why-the-cancelled-flag).

Nuxt auto-imports components from `components/`, so `<DataTableView>` is
available anywhere without an explicit import.

## `.client.vue` suffix

Rename the component to `DataTableView.client.vue` and Nuxt will only
mount it on the client — no `<ClientOnly>` wrapper needed:

```
components/
  DataTableView.client.vue
```

```vue
<!-- app.vue -->
<template>
  <DataTableView source="/data/trips.csv" />
</template>
```

Compared to `<ClientOnly>`, the `.client.vue` approach is less flexible
(the whole file is client-only) but more ergonomic for table-heavy
dashboards.

## Putting the library in a plugin

If multiple pages need a shared manager (e.g., `FilterPresetManager`),
create it in a client-only plugin:

```ts
// plugins/data-table.client.ts
import { FilterPresetManager, SessionStore } from '@jeyabbalas/data-table';

export default defineNuxtPlugin(() => {
  const presets = new FilterPresetManager();
  const store = new SessionStore();

  return {
    provide: { dataTable: { presets, store } },
  };
});
```

Use inside a component:

```vue
<script setup lang="ts">
const { $dataTable } = useNuxtApp();
// … `props`, `host`, `table`, `cancelled` and `onBeforeUnmount` as above …

onMounted(async () => {
  await $dataTable.store.open();
  if (cancelled || !host.value) return;
  const created = await createDataTable({
    container: host.value,
    source: props.source,
    bridgeOptions: { workerUrl: '/dt-worker.js' },
    presets: { manager: $dataTable.presets },
    persistence: { sessionStore: $dataTable.store },
  });
  if (cancelled) {
    await created.destroy();
    return;
  }
  table = created;
});
</script>
```

The `.client.ts` suffix ensures the plugin only runs on the client,
skipping it entirely during SSR.

## Static fixtures

Place data under `public/`:

```
public/
  data/
    trips.csv
```

Reference them with absolute paths — Nuxt serves `public/` at the site
root.

## Self-hosted WASM

Same pattern as Next.js: pin `@duckdb/duckdb-wasm` to exactly
`1.33.1-dev57.0`, copy its `duckdb-browser-eh.worker.js`, `duckdb-eh.wasm`,
`duckdb-browser-mvp.worker.js` and `duckdb-mvp.wasm` into `public/duckdb/`,
point `bridgeOptions.duckdbBundles` at them, beside `workerUrl`, and mirror
DuckDB's `icu`, `parquet` and `json` extensions. See
[CSP and offline](../guides/csp-and-offline.md).

## CSP

Add to `nuxt.config.ts`:

```ts
export default defineNuxtConfig({
  nitro: {
    routeRules: {
      '/**': {
        headers: {
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
            "worker-src 'self' blob:; connect-src 'self'; style-src 'self'",
        },
      },
    },
  },
});
```

This policy is only the table's part. Nuxt itself needs more: its inline
`window.__NUXT__` script and inline styles need a nonce or hash setup of
their own (the `nuxt-security` module, say), and this combination is
untested. Check that the header reaches every response, the library's
worker script among them: a library worker started from a URL takes the
policy sent with its script, not the page's. See
[CSP and offline](../guides/csp-and-offline.md#send-it-with-every-response).

## Gotchas

- **`WORKER_CRASHED` in production only.** The worker's copy is missing, or its URL is: open `/dt-worker.js` in the browser, and see [First: serve the library's worker](#first-serve-the-librarys-worker).
- **Forgetting `<ClientOnly>` or `.client.vue`.** Trying to render the table during SSR causes errors like "document is not defined" — the library uses `document`/`window`/`Worker` directly.
- **`useAsyncData` doesn't help.** The library isn't a data fetcher; it mounts DOM and opens a worker. Don't wrap `createDataTable` in `useAsyncData`.
- **Module auto-import weirdness.** Nuxt auto-imports `useNuxtApp` but not the `@jeyabbalas/data-table` symbols. Import those explicitly.
- **HMR of `.client.vue` components.** Hot-module reload re-runs the component's setup; make sure your `onBeforeUnmount` fires cleanly. Check for `DestroyedError` warnings in the console.

## Related

- Vue 3: [Vue integration](./vue.md) for the underlying mount pattern
- CSP / offline: [CSP and offline guide](../guides/csp-and-offline.md)
- Vite: [Vite integration](./vite.md) (Nuxt builds with Vite by default)
