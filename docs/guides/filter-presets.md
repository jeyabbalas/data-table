# Filter presets

A _preset_ is a named collection of filters (plus optional sort state) that
can be saved, loaded, renamed, deleted, exported to JSON, and imported
back. The built-in preset panel in the filter bar handles the common UI,
but the `FilterPresetManager` API is also directly accessible if you want
to drive it from your own UI.

## You'll learn how to

- Save the current filter state as a named preset
- Load, rename, and delete presets
- Export presets to JSON for sharing between users
- Import presets (including validation and error handling)
- Share presets across multiple tables

## Prerequisites

- Read: [Filters guide](./filters.md), [API reference — `FilterPresetManager`](../api-reference.md#filter-presets)
- Runnable example: [`examples/09-multi-table`](../../examples/09-multi-table/)

## Minimal example

```ts
const preset = sharedPresets.save('Weekend trips', table.state.filters.get());
console.log('Saved preset:', preset.id);

// Later:
sharedPresets.load(preset.id, table.actions);
```

The built-in UI (a "Presets" button in the filter bar) covers the same
operations; reach for the API directly when you need custom UI or
automation.

## Accessing the manager

If you didn't pass a manager, `createDataTable` creates one internally.
You can pass your own to control its lifetime:

```ts
import { FilterPresetManager } from '@jeyabbalas/data-table';

const manager = new FilterPresetManager();

await createDataTable({
  container,
  source,
  presets: { manager },
});
```

Reach it via `manager.presets.subscribe(...)` for a reactive list, or the
convenience `manager.getPresets()`.

## Preset shape

```ts
interface FilterPreset {
  id: string; // UUID
  name: string;
  description?: string;
  filters: SerializedFilter[]; // Dates wrapped as { __date__: ISO8601 }
  sortColumns?: SortColumn[];
  createdAt: number; // Unix ms
  updatedAt: number; // Unix ms
}
```

`filters` is stored in serialized form so the preset JSON-serializes
losslessly: a `Date` round-trips via the `__date__` wrapper, and the open end
of a "greater than" or "less than" filter, `Infinity` or `-Infinity` in the
live filter, is `null` in the file. When loaded, filters are deserialized
back to live `Date` objects and open ends. A `bigint` is written as its
digits, as text, which DuckDB compares as the column's own type.

## CRUD

```ts
// Save
const preset = manager.save(
  'Weekend trips',
  table.state.filters.get(),
  table.state.sortColumns.get(), // optional
  'Filters for weekend traffic', // optional description
);

// Load — replaces current filters and optional sort, as one undo step
manager.load(preset.id, table.actions);

// Update — overwrite a preset's filters with the current state
manager.update(preset.id, table.state.filters.get());

// Rename
manager.rename(preset.id, 'Weekend analysis');

// Delete
manager.delete(preset.id);

// Replace all (rarely used; for session restore)
manager.loadPresets(arrayOfPresets);
```

A load applies via `actions.loadFilterPreset()`, which replaces the entire
filter list (and optionally sort) inside a single undo step. Ctrl/Cmd-Z
then restores the whole pre-load state, not filter by filter.

## Subscribing to changes

`manager.presets` is a `Signal<FilterPreset[]>`. Subscribe for reactive
UI:

```ts
const unsub = manager.presets.subscribe((presets) => {
  renderPresetList(presets);
});

// unsub() when done
```

Reading once:

```ts
const all = manager.getPresets(); // FilterPreset[]
```

## Export to JSON

```ts
const json = manager.exportToJSON();
// { "version": 1, "presets": [ { id, name, filters, … }, … ] }

const blob = new Blob([json], { type: 'application/json' });
const url = URL.createObjectURL(blob);

const a = document.createElement('a');
a.href = url;
a.download = 'presets.json';
a.click();
URL.revokeObjectURL(url);
```

The exported object is stable JSON — 2-space indented for readability,
`version: 1` at the top for future compatibility.

## Import from JSON

```ts
const fileInput = document.getElementById('preset-file') as HTMLInputElement;
fileInput.addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const json = await file.text();
  const { imported, errors } = manager.importFromJSON(json);
  console.log(`Imported ${imported} presets`);
  for (const err of errors) console.warn(err);
});
```

`importFromJSON` returns `{ imported: number, errors: string[] }`. Key
behaviors:

- **Validation.** Rejects invalid JSON, missing `version`, non-array `presets`, malformed entries. Each problem surfaces in `errors` as a descriptive string.
- **Per-filter validation.** Each filter's `type` must be one of the known discriminants; required fields are checked per type (e.g., `range` needs `min` and `max`, where `null` is an open end). A filter with a date that does not exist, such as `{ "__date__": "2024-13-45" }`, is skipped as invalid. An `annotated` filter needs the column `'__annotated__'`, severities this version knows (`'error'`, `'warning'`, `'info'`), and a `table` that is a string when it has one: a severity it does not know would keep rows by annotations the filter was not written for.
- **New IDs assigned on import.** Imported presets get new UUIDs to avoid collisions with existing ones.
- **Partial success OK.** A preset with some invalid filters is imported with those filters skipped and an error logged. A preset with _zero_ valid filters is rejected entirely.
- **Unknown filter types are silently dropped.** If a future library version adds a new filter type and you import a preset with it from a newer export, the unknown filter is skipped rather than failing the whole import. That's deliberate for forward compatibility.

## Presets from other people

> **Warning.** A preset can hold SQL, and loading the preset runs it. A
> `raw-sql` filter can read every column, run several statements, and send
> the table to another server. Its chip shows only the label its author
> chose, and `expressionFilter: false` does not stop it. Import presets, from
> a file or a link, only from people you trust, or refuse the ones that hold
> SQL.

This manager refuses them. Pass it as `presets: { manager }`, and the preset
panel's Import button refuses them too:

```ts
import { FilterPresetManager } from '@jeyabbalas/data-table';

/** Whether a preset file holds a raw SQL filter, or cannot be read. */
function mayHoldSQL(json: string): boolean {
  try {
    // Look in the parsed presets: a search of the text for "raw-sql" misses
    // the same word written with an escape, "raw\u002dsql".
    const { presets } = JSON.parse(json) as { presets: { filters: { type: string }[] }[] };
    return presets.some((preset) => preset.filters.some((filter) => filter.type === 'raw-sql'));
  } catch {
    return true;
  }
}

class SafePresetManager extends FilterPresetManager {
  override importFromJSON(json: string): { imported: number; errors: string[] } {
    if (!mayHoldSQL(json)) return super.importFromJSON(json);
    return { imported: 0, errors: ['Not a preset file, or one that holds SQL'] };
  }
}

const manager = new SafePresetManager();
const table = await createDataTable({ container, source, presets: { manager } });
```

It refuses the whole file, since a preset without its SQL filter would show
more rows than its author meant. `loadPresets()` checks nothing: give it only
lists your own app wrote.

## Presets across multiple tables

A single `FilterPresetManager` can back any number of tables. A preset
saved while working with table A is visible to table B's preset panel; if
the target table has the referenced columns, the preset loads fine. If
it doesn't, the filters still apply (the underlying `addFilter` accepts
any column name), but they'll match zero rows.

```ts
const shared = new FilterPresetManager();
const trips = await createDataTable({ …, presets: { manager: shared } });
const users = await createDataTable({ …, presets: { manager: shared } });
```

See [multi-table guide](./multi-table.md) for the full pattern.

## Persistence

Presets are _not_ auto-persisted by the `FilterPresetManager` itself —
they live in a memory signal. However, session persistence (IndexedDB) does
store filter presets as part of the session snapshot, so they survive
page reloads. The flow:

1. User saves a preset → `FilterPresetManager` updates its signal
2. AutoSave debounces and writes a `SessionSnapshot` (including `filterPresets`) to IDB
3. On next mount, `createDataTable` reads the snapshot and calls `manager.loadPresets(snapshot.filterPresets)`

With a manager you pass in (`presets: { manager }`), which other tables may
use too, step 3 merges the saved presets into the manager's list instead: see
[Several tables, one list](./multi-table.md#several-tables-one-list).

If you've disabled session persistence (`persistence: false`), presets
don't survive reloads unless you export them yourself.

## Recipes

### Prompt the user for a preset name

```ts
const btn = document.getElementById('save-preset')!;
btn.addEventListener('click', () => {
  const name = prompt('Preset name:');
  if (!name) return;
  manager.save(name, table.state.filters.get(), table.state.sortColumns.get());
});
```

### Share a preset link via URL

> **Warning.** Anyone can write such a link, and a preset can hold SQL that
> sends the table to another server. Read a link only with the
> `SafePresetManager` of
> [Presets from other people](#presets-from-other-people), which refuses SQL,
> or, if your users share raw SQL filters, only from people you trust.

```ts
// Sharing:
const outgoing = new FilterPresetManager();
outgoing.save('Shared view', table.state.filters.get(), table.state.sortColumns.get());
const url = new URL(location.href);
url.searchParams.set('preset', outgoing.exportToJSON());
await navigator.clipboard.writeText(url.href);

// On the receiving page, once `createDataTable()` has resolved:
const json = new URLSearchParams(location.search).get('preset');
if (json) {
  const incoming = new SafePresetManager();
  const { errors } = incoming.importFromJSON(json);
  const [shared] = incoming.getPresets();
  if (shared) incoming.load(shared.id, table.actions);
  else console.warn('The link was refused:', errors);
}
```

Each side uses a manager of its own, so a link does not add to the user's
presets, and sharing or opening one twice does not meet a name that is taken.

### Build your own preset list UI

```ts
const listEl = document.getElementById('presets')!;

manager.presets.subscribe((presets) => {
  listEl.innerHTML = '';
  for (const p of presets) {
    const li = document.createElement('li');
    li.textContent = p.name;
    li.addEventListener('click', () => manager.load(p.id, table.actions));
    listEl.appendChild(li);
  }
});
```

## Gotchas

- **`save()` throws on empty name.** A name trimmed to empty string is rejected with `ConfigurationError`.
- **`rename()` on empty name is a no-op.** Unlike `save`, rename silently skips — the built-in panel uses this to avoid accidentally clearing names.
- **Loading a preset clears all existing filters.** It's a replace, not a merge. To merge, add the preset's filters yourself, each through `deserializeFilter` (from `@jeyabbalas/data-table`), which turns the stored form of a date back into a `Date`; it returns `null` for a filter type it does not know:

  ```ts
  for (const saved of preset.filters) {
    const filter = deserializeFilter(saved);
    if (filter) table.actions.addFilter(filter);
  }
  ```

- **Presets don't track which table saved them.** If you save in one table and load in another, no compatibility check is done. Encode the source table in the preset name, or wrap `load` in your own guard. An `annotated` filter names the table it was saved on, but a load points it at the annotated rows of the table it is loaded on.
- **Import assigns fresh UUIDs.** A preset exported with id `abc` becomes a preset with id `xyz` after import. Don't rely on ID stability across sessions.
- **Session persistence-disabled mode.** Presets evaporate on reload unless you export them. The preset panel's "Export" button is your friend.
- **Large preset collections.** `exportToJSON()` stringifies the entire list; a hundred presets with complex filters can run to kilobytes. That's fine for sharing; it's just worth knowing for quota-conscious IDB storage.

## Related

- Filters: [Filters guide](./filters.md) for the eight filter types each preset contains
- Multi-table: [Multi-table dashboards](./multi-table.md) for shared preset patterns
- Session persistence: [Session persistence guide](./session-persistence.md) for how presets survive reloads
- API reference: [`FilterPresetManager`](../api-reference.md#filter-presets)
- Source: `src/filters/FilterPresets.ts`
