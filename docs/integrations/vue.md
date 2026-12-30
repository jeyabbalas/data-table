# Vue 3

Create the table in `onMounted`, destroy it in `onBeforeUnmount`. For
reactive data sources, `watch` the `source` ref and call
`table.loadData(newSource)` without re-creating the table.

## Minimal example

```vue
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

const props = defineProps<{ source: File | string }>();
const host = ref<HTMLElement | null>(null);
let table: DataTable | undefined;
let cancelled = false;

onMounted(async () => {
  if (!host.value) return;
  const { source } = props;
  const created = await createDataTable({ container: host.value, source });
  if (cancelled) {
    // The component went away while the table was loading.
    await created.destroy();
    return;
  }
  table = created;
});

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

## Why the `cancelled` flag

`createDataTable` is async. When the component goes away before it resolves,
a quick visit to a page is enough, `onBeforeUnmount` finds `table` still
unset and has nothing to destroy. The table then finishes loading into an
element that is no longer on the page, and it and its two workers run until
the tab closes. `cancelled` tells the code after the `await` to destroy the
table it just got.

## Reactive source changes

Re-load data inside the existing table rather than destroying and
recreating it:

```vue
<script setup lang="ts">
import { watch } from 'vue';
// … the setup above, with one more line at the end of onMounted, for a
// source that changed while the table was loading:
//   if (props.source !== source) await created.loadData(props.source);

watch(
  () => props.source,
  async (next) => {
    if (table && !table.isDestroyed()) {
      await table.loadData(next);
    }
  },
);
</script>
```

If the schema changes between sources, call `clearSession()` before
`loadData()` to reset filter/column state that references old column names.

## Subscribing to events (reactive)

```vue
<script setup lang="ts">
// … the setup above, with the subscription at the end of onMounted …

const filteredCount = ref(0);

onMounted(async () => {
  if (!host.value) return;
  const created = await createDataTable({ container: host.value, source: props.source });
  if (cancelled) {
    await created.destroy();
    return;
  }
  table = created;
  table.on('filterChange', ({ filteredRowCount }) => {
    filteredCount.value = filteredRowCount;
  });
});
</script>

<template>
  <div ref="host" style="height: 600px" />
  <p>Matching: {{ filteredCount.toLocaleString() }}</p>
</template>
```

`destroy()` removes the subscription with the table. `table.on()` returns a
function that removes it earlier.

## Vue reactivity caveats

- **Don't pass a reactive `ref` as `container`.** The library wants a raw
  `HTMLElement`. Use `host.value` inside `onMounted`, not `host` directly.
- **Don't make the `table` object reactive.** It's a big imperative
  object with methods; wrapping it in `ref()` or `reactive()` can trigger
  proxy-based recursion issues. Keep it in a plain `let` at module scope
  or inside `<script setup>`.
- **Props are reactive.** `props.source` is a Vue ref-like; if you
  dereference it in a one-time setup, you lose reactivity. Use `watch` for
  anything that should update.

## Composable wrapper

For reuse across multiple components:

```ts
// composables/useDataTable.ts
import { onMounted, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';

export function useDataTable(hostRef: Ref<HTMLElement | null>, source: Ref<File | string | null>) {
  let table: DataTable | undefined;
  let cancelled = false;
  const filteredCount = ref(0);

  async function load(next: File | string) {
    try {
      await table?.loadData(next);
    } catch (error) {
      // Going away stops a load that is still running: nothing to report.
      if (!cancelled) throw error;
    }
  }

  onMounted(async () => {
    if (!hostRef.value) return;
    const created = await createDataTable({ container: hostRef.value });
    if (cancelled) {
      await created.destroy();
      return;
    }
    table = created;
    table.on('filterChange', ({ filteredRowCount }) => {
      filteredCount.value = filteredRowCount;
    });
    if (source.value) await load(source.value);
  });

  watch(source, async (next) => {
    if (next) await load(next);
  });

  onBeforeUnmount(async () => {
    cancelled = true;
    if (table && !table.isDestroyed()) await table.destroy();
  });

  return { filteredCount };
}
```

The table mounts without a source, so `source` can start as `null`, as it
does with a file picker.

## Gotchas

- **Host element is null on first render.** Use `onMounted` — by that time `ref` is populated.
- **Async mount + fast unmount race.** If the parent unmounts before `createDataTable()` resolves, `onBeforeUnmount` sees `table === undefined`. Keep the [`cancelled` flag](#why-the-cancelled-flag) in every variation of the recipe.
- **Avoid deep-reactive proxies on the table object.** Vue's reactivity system tries to recursively track property access; keep `table` out of `reactive()` / `ref()`.
- **SSR.** Vue SSR (Nuxt Universal Mode) can't run this library server-side. See the [Nuxt integration](./nuxt.md) for `<ClientOnly>` patterns.

## Related

- Nuxt: [Nuxt integration](./nuxt.md) for SSR-safe mounting
- Events: [Events guide](../guides/events.md)
- API reference: [`createDataTable`](../api-reference.md#createdatatable), [`DataTable.loadData`](../api-reference.md#datatable-interface)
