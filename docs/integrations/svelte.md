# Svelte

The cleanest integration uses Svelte's `onMount` and `onDestroy`, or the
`use:action` directive for reusable mounting logic. Both Svelte 4 and
Svelte 5 (with runes) work the same way — the library is framework-agnostic.

## Minimal example (Svelte 4/5)

```svelte
<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
  import '@jeyabbalas/data-table/styles';

  export let source: File | string;

  let host: HTMLElement;
  let table: DataTable | undefined;
  let cancelled = false;

  onMount(async () => {
    const created = await createDataTable({ container: host, source });
    if (cancelled) {
      // The component went away while the table was loading.
      await created.destroy();
      return;
    }
    table = created;
  });

  onDestroy(async () => {
    cancelled = true;
    if (table && !table.isDestroyed()) await table.destroy();
  });
</script>

<div bind:this={host} style="height: 600px"></div>
```

The height on the host is a requirement, not styling. The table virtualizes
against the container's measured height and renders only the rows that fit;
an unbounded container silently defeats virtualization. See
[Sizing the container](../../README.md#sizing-the-container).

The `cancelled` flag matters as much. `createDataTable` is async, and when
the component goes away before it resolves, `onDestroy` finds `table` still
unset. Without the flag, the table finishes loading into an element that is
no longer on the page, and it and its two workers run until the tab closes.

## Svelte 5 with runes

```svelte
<script lang="ts">
  import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
  import '@jeyabbalas/data-table/styles';

  let { source }: { source: File | string } = $props();

  let host: HTMLElement;

  $effect(() => {
    let cancelled = false;
    let table: DataTable | undefined;

    (async () => {
      const created = await createDataTable({ container: host, source });
      if (cancelled) {
        await created.destroy();
        return;
      }
      table = created;
    })();

    return () => {
      cancelled = true;
      if (table && !table.isDestroyed()) void table.destroy();
    };
  });
</script>

<div bind:this={host} style="height: 600px"></div>
```

The effect reads `source` before its first `await`, so a new source runs it
again: the cleanup destroys the old table, and a new one loads.

Don't wrap `table` in `$state`: it's a big imperative object and Svelte's
proxy doesn't play well with it. To show something off the table, copy it
into a `$state` of its own from an event, as
[below](#event-subscriptions).

## `use:action` directive (reusable pattern)

```ts
// actions/dataTable.ts
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

export function dataTable(node: HTMLElement, params: { source: File | string }) {
  let table: DataTable | undefined;
  let source = params.source;
  let cancelled = false;

  void (async () => {
    const loading = source;
    const created = await createDataTable({ container: node, source });
    if (cancelled) {
      await created.destroy();
      return;
    }
    table = created;
    // `source` changed while the table was loading.
    if (source !== loading) await created.loadData(source);
  })();

  return {
    update(next: { source: File | string }) {
      if (next.source === source) return;
      source = next.source;
      if (table && !table.isDestroyed()) void table.loadData(source);
    },
    destroy() {
      cancelled = true;
      if (table && !table.isDestroyed()) void table.destroy();
    },
  };
}
```

Usage:

```svelte
<script lang="ts">
  import { dataTable } from './actions/dataTable';

  export let source: File | string;
</script>

<div use:dataTable={{ source }} style="height: 600px"></div>
```

The action mounts into the node but doesn't size it — the host element
still needs its own bounded height, here and at every call site.

## `{#key}` to force re-mount

If you want the table to re-create (not just reload) when `source`
changes:

```svelte
{#key source}
  <div use:dataTable={{ source }} style="height: 600px"></div>
{/key}
```

Svelte tears down the element and its action, and remounts a fresh one.
Rarely necessary — `loadData()` on the existing instance is usually what
you want, since it preserves the worker.

## Event subscriptions

```svelte
<script lang="ts">
  /* … the minimal example's setup, with the subscription at the end of onMount … */

  let matching = 0;

  onMount(async () => {
    const created = await createDataTable({ container: host, source });
    if (cancelled) {
      await created.destroy();
      return;
    }
    table = created;
    table.on('filterChange', ({ filteredRowCount }) => {
      matching = filteredRowCount;
    });
  });
</script>

<div bind:this={host} style="height: 600px"></div>
<p>Matching: {matching.toLocaleString()}</p>
```

With runes, declare it `let matching = $state(0)`, and subscribe in the
effect, after `table = created`. `destroy()` removes the subscription with
the table; `table.on()` returns a function that removes it earlier.

## Gotchas

- **`onDestroy` runs after `onMount` returns, but the `createDataTable()` Promise may still be pending.** Keep the `cancelled` flag in every variation of the recipe.
- **SvelteKit SSR.** The library is browser-only. Mount components inside `<svelte:fragment slot>`s that run client-side only, or wrap with `{#if browser}` from `$app/environment`.
- **Don't put `table` in a `$state` rune.** Unless you need reactivity on fields inside the table object. Svelte 5's proxy can loop on deep object access.
- **`use:action`'s `update()` receives new params only when the params expression identity changes.** If you pass `{ source }` inline, Svelte compares param objects by reference each render. Memoize or pass flat props.

## Related

- Events: [Events guide](../guides/events.md)
- API reference: [`createDataTable`](../api-reference.md#createdatatable), [`DataTable.loadData`](../api-reference.md#datatable-interface)
