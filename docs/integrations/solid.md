# SolidJS

Mount in a `createEffect` that depends on your source signal; destroy in
`onCleanup`. Solid's fine-grained reactivity means you can directly drive
external UI from `table.on(...)` subscriptions without any framework
glue.

These recipes are for Solid 1 (`npm install solid-js@1`). In Solid 2, which
npm installs by default, `createEffect` takes two functions, and they do not
work as written.

## Minimal example

```tsx
import { createEffect, onCleanup, type Component } from 'solid-js';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

interface Props {
  source: File | string;
}

export const Table: Component<Props> = (props) => {
  let host: HTMLDivElement | undefined;

  createEffect(() => {
    // Read it here: Solid follows only what runs before the first `await`.
    const source = props.source;
    if (!host) return;
    let cancelled = false;
    let table: DataTable | undefined;

    void createDataTable({ container: host, source })
      .then((created) => {
        if (cancelled) {
          void created.destroy();
          return;
        }
        table = created;
      })
      .catch((error: unknown) => {
        // A failed load has already removed the table; report it.
        if (!cancelled) console.error(error);
      });

    // Runs before the effect runs again, and when the component goes away.
    onCleanup(() => {
      cancelled = true;
      if (table && !table.isDestroyed()) void table.destroy();
    });
  });

  return <div ref={host} style={{ height: '600px' }} />;
};
```

The host element's height is a requirement, not styling. The table
virtualizes against the container's measured height and renders only the
rows that fit; an unbounded container silently defeats virtualization. See
[Sizing the container](../../README.md#sizing-the-container).

The `cancelled` flag is for a component that goes away, or gets a new
source, before `createDataTable()` resolves: `table` is not set yet when
`onCleanup` runs. Without the flag, that table finishes loading into an
element that is no longer on the page, and it and its two workers run until
the tab closes.

`createEffect` tracks `props.source` automatically — it re-runs when the
parent passes a new source, and a new table replaces the old one. For most
use cases, keep one table and call `loadData()` on it instead. It mounts
without a source, and each source, the first too, is a load:

```tsx
import { createEffect, onCleanup, onMount } from 'solid-js';

onMount(() => {
  if (!host) return;
  let cancelled = false;
  const mounted = createDataTable({ container: host });

  createEffect(() => {
    const source = props.source; // read before the first `await`, as above
    mounted
      .then((table) => (cancelled ? undefined : table.loadData(source)))
      .catch((error: unknown) => {
        if (!cancelled) console.error(error);
      });
  });

  onCleanup(() => {
    cancelled = true;
    // Waits for the table if it is still starting.
    mounted.then(
      (table) => table.destroy(),
      () => {},
    );
  });
});
```

## Event subscriptions drive Solid signals

Solid's `createSignal` makes event plumbing ergonomic. Subscribe where the
table is created, after `table = created` in the first example:

```tsx
import { createSignal } from 'solid-js';

const [count, setCount] = createSignal(0);

// in the effect, after `table = created`:
created.on('filterChange', ({ filteredRowCount }) => setCount(filteredRowCount));

// in the component's JSX:
<p>Matching: {count().toLocaleString()}</p>;
```

An effect of its own would not do: `table` is not a signal, so an effect
that reads it runs once, before there is a table. `destroy()` removes the
subscription with the table.

## Gotchas

- **Async race.** Like React, creating + destroying in fast succession can race. Keep the `cancelled` flag in every variation of the recipe.
- **`table` ref should not be a Solid signal.** Making the table object reactive would trap every method call through the signal's get-accessor. Keep it in a plain `let`.
- **SSR.** Solid-Start / SolidStart-style SSR can't run this library server-side. Wrap in `<Show when={isServer === false}>` or defer with `clientOnly`.
- **`onCleanup` returning a Promise.** The Promise result is ignored; Solid doesn't await cleanup functions. If you need to ensure destroy completes before the next effect runs, chain through a shared ref.

## Related

- Events: [Events guide](../guides/events.md)
- API reference: [`createDataTable`](../api-reference.md#createdatatable), [`DataTable.loadData`](../api-reference.md#datatable-interface)
