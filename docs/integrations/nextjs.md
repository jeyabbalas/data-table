# Next.js

The library is browser-only — no SSR support. Next.js patterns for
client-only components differ between the App Router (Next 13+) and the
Pages Router. Both are covered here. Next.js serves the library's Web Worker
by itself, with Turbopack and with webpack, in `next dev` and in
`next build`; an app that ran 0.10.1 or older has
[something to remove](#an-app-set-up-for-0101-or-older).

## App Router — Next 13+

Mark your component with `'use client'`, then use the standard React
mount pattern:

```tsx
// components/DataTableView.tsx
'use client';

import { useEffect, useRef } from 'react';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

export function DataTableView({ source }: { source: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    let cancelled = false;
    let instance: DataTable | undefined;

    void createDataTable({
      container: hostRef.current,
      source,
    })
      .then((t) => {
        if (cancelled) {
          void t.destroy();
          return;
        }
        instance = t;
      })
      .catch((error: unknown) => {
        // A table that could not start has removed itself; report it.
        if (!cancelled) console.error(error);
      });

    return () => {
      cancelled = true;
      if (instance && !instance.isDestroyed()) void instance.destroy();
    };
  }, [source]);

  return <div ref={hostRef} style={{ height: 600 }} />;
}
```

The host element's height is a requirement, not styling. The table
virtualizes against the container's measured height and renders only the
rows that fit; an unbounded container silently defeats virtualization. If you
prefer `height: 100%` or `flex: 1` over a fixed height, every ancestor up
to `<html>` needs a resolved height too — including the `<body>` your root
layout renders. See
[Sizing the container](../../README.md#sizing-the-container).

Use it from a server component or another client component:

```tsx
// app/dashboard/page.tsx
import { DataTableView } from '@/components/DataTableView';

export default function Page() {
  return <DataTableView source="/data/trips.csv" />;
}
```

Next.js prerenders client components on the server too: there,
`DataTableView` renders its empty `<div>`. The table is created in
`useEffect`, which runs only in the browser.

### Dynamic import for heavier isolation

If you want to guarantee no server-side evaluation even of the component's
module (e.g., if your bundler chains imports that pull in browser-only
code), use `next/dynamic`. Next.js refuses `ssr: false` in a server
component, so give the `dynamic()` call a `'use client'` file of its own:

```tsx
// components/DataTableLoader.tsx
'use client';

import dynamic from 'next/dynamic';

export const DataTableLoader = dynamic(
  () => import('./DataTableView').then((m) => m.DataTableView),
  { ssr: false, loading: () => <p>Loading table…</p> },
);
```

```tsx
// app/dashboard/page.tsx
import { DataTableLoader } from '@/components/DataTableLoader';

export default function Page() {
  return <DataTableLoader source="/data/trips.csv" />;
}
```

`ssr: false` tells Next.js never to render the table's component on the
server. The first paint shows `loading`; the client then loads the
component's code and renders it.

## Pages Router

```tsx
// pages/dashboard.tsx
import dynamic from 'next/dynamic';

const DataTableView = dynamic(
  () => import('../components/DataTableView').then((m) => m.DataTableView),
  { ssr: false },
);

export default function DashboardPage() {
  return <DataTableView source="/data/trips.csv" />;
}
```

`DataTableView` is the component above. `dynamic()` wants the component
itself, so `.then` picks the named export; a default export needs no
`.then`.

## Asset serving

Place fixtures under `public/`:

```
public/
  data/
    trips.csv
    trips.parquet
```

Reference them with absolute paths (`/data/trips.csv`) — Next.js serves
everything under `public/` at the site root.

## Static WASM bundles

If you need offline / strict-CSP deployments with self-hosted DuckDB
bundles (see [CSP and offline](../guides/csp-and-offline.md)):

1. Pin `@duckdb/duckdb-wasm` to exactly `1.33.1-dev57.0`, and copy
   `duckdb-browser-eh.worker.js`, `duckdb-eh.wasm`,
   `duckdb-browser-mvp.worker.js` and `duckdb-mvp.wasm` from its `dist/`
   into `public/duckdb/`.
2. Point `bridgeOptions.duckdbBundles` at those URLs. Relative URLs resolve
   against the page:

```tsx
'use client';

const bundles = {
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
  bridgeOptions: { duckdbBundles: bundles },
});
```

3. Offline or under a strict CSP, mirror DuckDB's `icu`, `parquet` and
   `json` extensions too: see
   [CSP and offline → DuckDB's extensions](../guides/csp-and-offline.md#duckdbs-extensions).

## CSP

Next.js sets permissive CSP by default. If you override it, send one policy
with every response, the worker scripts' too:

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'
```

This policy is only the table's part, and as it stands it blocks Next.js
itself: its inline `self.__next_f.push` scripts, `next/font` and inline
styles need a nonce or hash setup of their own (Next.js's middleware
nonces), and this combination is untested. The table needs neither
`'unsafe-inline'` nor `'unsafe-eval'`. It does need `'wasm-unsafe-eval'`,
for DuckDB to compile its `.wasm`, and `blob:` in `worker-src`, for DuckDB's
worker. Size the table's container in a stylesheet: the policy drops
`style` attributes. See
[CSP and offline](../guides/csp-and-offline.md#the-content-security-policy).

## An app set up for 0.10.1 or older

Up to 0.10.1, Next.js could not find the library's worker script. The app
built, and then showed a blank page: `createDataTable()` rejected with a
`WorkerInitError` coded `WORKER_CRASHED`. This page had you copy the script to
`public/dt-worker.js` on every install, and pass
`bridgeOptions: { workerUrl: '/dt-worker.js' }`.

From 0.10.2 on you need neither. An app that has both keeps working, as long
as its `postinstall` script goes on copying the file, which belongs to one
version of the library. To take them out, remove the `workerUrl` from every
`createDataTable()` and `new WorkerBridge()` call, then the script and
`public/dt-worker.js`. Keep both if an `assetPrefix` puts your scripts on
another origin than the page: a browser starts no worker from there.

## Route-change cleanup

Next.js unmounts route-component trees on navigation, which runs the
effect cleanup (`destroy()`). On navigation back, a fresh table mounts.
If session persistence is enabled (default), filters/columns restore.

## Gotchas

- **`'use client'` is non-inheritable.** Every component that touches browser-only APIs needs it or must be imported from one that has it.
- **Don't import the library in a server component.** Even a top-level `import` evaluates during SSR. Confine library imports to client components.
- **`WORKER_CRASHED`, or a blank page.** The library is 0.10.1 or older, or the app still passes the `workerUrl` it needed then, and the copy of the worker is gone: see [An app set up for 0.10.1 or older](#an-app-set-up-for-0101-or-older).
- **`next/dynamic`'s loading state is your friend.** Render a skeleton or spinner during the client-only load instead of a blank area.
- **Streaming SSR and React 18.** The library's mounting happens in `useEffect`, which only runs after hydration. Streaming doesn't change that — the table appears after the component hydrates.

## Related

- React: [React integration](./react.md) for the underlying mount pattern
- CSP / offline: [CSP and offline guide](../guides/csp-and-offline.md)
- Webpack: [Webpack integration](./webpack.md) (Next.js 15 and older build with webpack by default, Next.js 16 with Turbopack)
