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

// Replace all (rarely used; for session restore). Checks nothing: only for a
// list you trust. Anything else goes through importFromJSON.
manager.loadPresets(arrayOfPresets);
```

A load applies via `actions.loadFilterPreset()`, which replaces the entire
filter list (and optionally sort) inside a single undo step. Ctrl/Cmd-Z
then restores the whole pre-load state, not filter by filter.

Names are unique. `save` and `rename` throw a `ConfigurationError` coded
`PRESET_DUPLICATE_NAME` for a name another preset has; the panel says so
instead, and keeps what the user typed.

### Filters the table cannot run

A preset can name a column the table does not have: it was saved on another
table, came from a file, or names a derived column since removed. Its filters
and sorts on such a column are left out at once.

DuckDB then tests the other filters, before any query uses them, which takes
a few milliseconds. One it cannot run, such as `city IN ('NY')` where `city`
holds numbers now, or a regular expression it does not take, is taken out
too, as part of the same undo step. The filters that fit stay. So right after
`loadFilterPreset()` returns, `state.filters` can hold a filter that is gone
a moment later; `filterChange` fires once, for those that stay.

One `warning` event names all the filters left out. The table shows more rows
than the preset's author meant, so tell the user:

```ts
table.on('warning', ({ code, details }) => {
  if (code !== 'FILTERS_DROPPED') return;
  for (const { filter, reason } of details!.filters as { filter: Filter; reason: string }[]) {
    showToast(`Filter on ${filter.column} left out: ${reason}`);
  }
});
```

A filter that fails only on some values, such as raw SQL with a `CAST` that
one row breaks, is not found this way. The grid says why it shows no rows
then ([Troubleshooting §30](../troubleshooting.md#30-could-not-load-the-rows-over-the-grid-and-error-fetching-rows-in-the-console)).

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

`importFromJSON` returns `{ imported: number, errors: string[] }`, and
`rawSQLRefused: number` beside them when it refused a preset for its SQL. Key
behaviors:

- **Raw SQL refused.** A preset that holds a `raw-sql` filter is not imported, unless you pass `{ allowRawSQL: true }`. Read [Presets from other people](#presets-from-other-people) before you do.
- **Validation.** Rejects invalid JSON, missing `version`, non-array `presets`, malformed entries. Each problem surfaces in `errors` as a descriptive string.
- **Per-filter validation.** Each filter's `type` must be one of the known discriminants; required fields are checked per type (e.g., `range` needs `min` and `max`, where `null` is an open end). A filter with a date that does not exist, such as `{ "__date__": "2024-13-45" }`, is skipped as invalid. An `annotated` filter needs the column `'__annotated__'`, severities this version knows (`'error'`, `'warning'`, `'info'`), and a `table` that is a string when it has one: a severity it does not know would keep rows by annotations the filter was not written for.
- **New IDs assigned on import.** Imported presets get new UUIDs to avoid collisions with existing ones.
- **Partial success OK.** A preset with some invalid filters is imported with those filters skipped and an error logged. A preset with _zero_ valid filters is rejected entirely.
- **Unknown filter types are silently dropped.** If a future library version adds a new filter type and you import a preset with it from a newer export, the unknown filter is skipped rather than failing the whole import. That's deliberate for forward compatibility.

## Presets from other people

**A preset with raw SQL is a program, not data.** Its `raw-sql` filter runs in
the browser of whoever loads it, with the access the table has. It can:

- read every column of every table on the same bridge, hidden columns included;
- run several statements, not just a condition;
- send what it read to any address the page may reach.

Nothing on the screen need show it. The chip reads as its author chose, such as
"status is active".

So an import refuses a preset that holds a raw SQL filter, by default, whether
your code calls `importFromJSON` or the user clicks Import in the panel. The
preset is refused as a whole, as without that filter it would show more rows
than its author meant. The other presets of the file are imported. A file your
user exported from this same table is no exception: nothing in a file proves
who wrote it. `errors` has a line that names the preset, and `rawSQLRefused`
counts them:

```ts
const { imported, errors, rawSQLRefused = 0 } = manager.importFromJSON(json);
if (rawSQLRefused > 0) console.warn('Holds SQL, not imported:', errors);
```

The panel says so too, until the next import or save, or until it closes.

### Allowing raw SQL

> **Warning.** With `allowRawSQL: true`, whoever writes a preset file can run
> code in your users' browsers: read the whole table, and send it to a server
> of their own. Turn it on only for files that your own users or your own
> server wrote. Never turn it on for a link, an upload or an attachment that
> can come from someone else.

There is one switch for your code and one for the panel's Import button. Both
are off by default, and neither turns the other on:

```ts
// One call of your own:
manager.importFromJSON(json, { allowRawSQL: true });

// The Import button of this table's Presets panel:
await createDataTable({ container, source, presets: { allowRawSQL: true } });
```

With it on, the list says "Holds an SQL expression" of such a preset, and the
tooltip there and on the filter's chip shows the SQL.

What the switch does not cover:

- **`expressionFilter: false`** takes the Expression button away, no more. It
  does not refuse a raw SQL filter, and leaving it `true` does not allow one
  in an import.
- **`loadPresets()`** checks nothing. Give it only a list your own app or
  server wrote; anything else goes through `importFromJSON`.
- **Presets already saved** with the table's session keep loading, raw SQL
  included, and so do those a user saves from an expression filter of their
  own. One imported before 0.11 is among them.
- **A saved session** can hold raw SQL as well: see
  [Session persistence](./session-persistence.md#snapshots-from-elsewhere).

A Content Security Policy limits where such SQL can send data, whatever let it
in: see [CSP and offline](./csp-and-offline.md#sql-from-someone-else).

## Presets across multiple tables

A single `FilterPresetManager` can back any number of tables. A preset
saved while working with table A is visible to table B's preset panel; if
the target table has the referenced columns, the preset loads fine. If
it doesn't, the filters and sorts on the missing columns are
[left out](#filters-the-table-cannot-run), with a `warning`.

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

> **Warning.** Anyone can write such a link and send it to your users. A
> preset with raw SQL runs code: it can read the whole table and send it to
> another server. `importFromJSON` refuses one by default. Do not pass
> `{ allowRawSQL: true }` here: see
> [Presets from other people](#presets-from-other-people).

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
  const incoming = new FilterPresetManager();
  const { errors } = incoming.importFromJSON(json);
  const [shared] = incoming.getPresets();
  if (shared) incoming.load(shared.id, table.actions);
  else console.warn('The link was refused:', errors);
}
```

A view with an expression filter in it cannot be shared this way: the import
refuses it, and the console says why. Each side uses a manager of its own, so a
link does not add to the user's presets, and sharing or opening one twice does
not meet a name that is taken.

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
