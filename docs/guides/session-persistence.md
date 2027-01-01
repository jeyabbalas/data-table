# Session persistence

By default, `@jeyabbalas/data-table` persists your filters, sort, column
layout, derived columns, undo/redo stack and annotations to IndexedDB (keyed
by the DuckDB table name) and auto-restores them next time the page loads.
Give the table a `tableName`: without one, nothing is saved.
This guide covers how that works, how to opt out, how to share storage across
multiple tables, and how to handle environments where IndexedDB isn't
available.

## You'll learn how to

- Understand what gets persisted and when
- Know what comes back when the data has changed, and add a vector column at
  every start
- Know where annotations are kept, and when they are written
- Opt out of persistence entirely or per-feature
- Share a `SessionStore` across multiple table instances
- Handle IndexedDB unavailability (private browsing, storage blocked)
- Know when the library saves, and how to force a save
- Clear a session programmatically

## Prerequisites

- Read: [API reference — `persistence` option](../api-reference.md#createdatatable), [API reference — `SessionStore`](../api-reference.md#sessionstore)

## What gets persisted

A session snapshot is a JSON-serializable object keyed by `tableName`:

| Field                                                                                | Content                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filters`                                                                            | All active filters (Dates wrapped as `{ __date__: ISO8601 }`)                                                                                                                                                                                              |
| `sortColumns`                                                                        | Current sort priorities                                                                                                                                                                                                                                    |
| `visibleColumns`, `columnOrder`, `pinnedColumns`, `columnWidths`, `hiddenColumnInfo` | Column layout state                                                                                                                                                                                                                                        |
| `derivedColumns`                                                                     | Expression and vector column definitions                                                                                                                                                                                                                   |
| `undoStack`, `redoStack`                                                             | Undo/redo history                                                                                                                                                                                                                                          |
| `vectorValuePool`                                                                    | Vector column values of the undo entries, each distinct array once                                                                                                                                                                                         |
| `filterPresets`                                                                      | Saved filter presets                                                                                                                                                                                                                                       |
| `annotations`                                                                        | Full `AnnotationFile` written by `table.annotations.toJSON()` — every annotation (row / column / cell) plus unknown app-defined fields. Kept in a database of its own; see [below](#annotations-in-a-database-of-their-own).                               |
| `columnHeaderTooltips`                                                               | Per-column structured tooltip content (`{ title?, description?, items? }`) attached via `actions.setColumnHeaderTooltip`. See the [column-header tooltips guide](./column-header-tooltips.md).                                                             |
| `dataFingerprint`                                                                    | What tells the data apart from other data: its rows, columns and types, a hash of its values, and the DuckDB version that made it. Saved once the table has a vector column or an annotation. See [When the data has changed](#when-the-data-has-changed). |
| `heldBack`                                                                           | What a change of the data kept from this session, and where it is stored.                                                                                                                                                                                  |

Other state (hovered row, focused cell, row selection) is transient and not
persisted.

The snapshot schema version (`SNAPSHOT_VERSION`, currently `5`) sits at the
top. On load, older versions are upgraded transparently — pre-v5 snapshots
load with empty `annotations` and absent `columnHeaderTooltips`, no error.
Unknown filter types from a newer version are silently dropped with a warning
to the console. `SessionStore.load()` returns a snapshot with its annotations
in `annotations`, wherever they were stored.

## Default behavior

```ts
const table = await createDataTable({
  container,
  source: '/data.csv',
  tableName: 'trips',
  // persistence: true,   // ← default
});
```

On mount:

1. Open the IndexedDB databases `dt-sessions` and `dt-annotations`
2. Look up a snapshot by `tableName` (here, `'trips'`), and its annotations
3. If one exists, restore filters/sort/columns/derived after data load. What
   belongs to the rows of other data is
   [held back](#when-the-data-has-changed) first. With
   derived columns, the filters, sort and columns are restored in one change
   with them: a filter or sort that names a derived column is read and
   counted once the VIEW that has the column is back, and one whose derived
   column does not come back is dropped. A derived column does not come back
   when its expression no longer binds, or when another column has its name
   in any letter case (`Total` restored beside a new file's `total`; see
   [Derived columns → Validation](./derived-columns.md#validation)), and a
   base column of the same name keeps its place. Each one that does not come
   back emits a `warning` coded `DERIVED_COLUMN_NOT_RESTORED`, with its name
   and the reason in `details`, and the next save leaves it out. An exact
   filter on a JSON column saved without a `valueType`, as before 0.9, is
   given `valueType: 'text'`, in the undo and redo entries too, and a long
   number held as text that is out of the column's range becomes a `number`,
   since it would fail every query. An annotated filter keeps the annotated
   rows of the table it comes back to. A filter that cannot run on the data
   is dropped, before any query uses it: one on a column that is gone, raw
   SQL that names one, or text for a column that holds numbers now. One
   `warning` coded `FILTERS_DROPPED` names them all, with the reasons, in
   `details.filters`, and the next save leaves them out
4. Subsequent mutations auto-save on a debounced timer

On unmount (call `table.destroy()`): the auto-save flushes a final snapshot,
and a save under way still lands.

### `tableName` determines the session key

A table loaded without a `tableName`, by `createDataTable` or by a later
`loadData()`, gets one the library makes up, such as
`table_1_1767052800000`, new at each load. No later visit could ask for a
session saved under it, so none is saved, and
`table.isPersistenceActive()` returns `false` while such data is shown.
Earlier versions saved one at every visit: the first `SessionStore` a page
opens deletes those records, and their annotations, in the background. A
[custom store](#annotations-in-a-database-of-their-own) is still given the sessions of
such a table, as it may keep them under a key of its own.

Two tables with the _same_ `tableName` share a snapshot — the second one
overwrites the first. Either provide unique `tableName` values when mounting
multiple tables, or pass a shared `SessionStore` (see below) and rely on the
keying.

### Per-dataset state is reset on `loadData`

`loadData` resets the table's per-dataset state before loading the new
dataset, then re-populates it from the new dataset's snapshot if one
exists. Specifically, `loadData` clears:

- the active filter / sort / column layout / undo–redo history (already
  done — `loadData` always reset these),
- the **owned** `FilterPresetManager`'s presets,
- the `AnnotationStore`,
- the worker bridge's SQL query cache.

A user-supplied (shared) `FilterPresetManager` passed via
`presets: { manager }` is **not** cleared — sharing across tables is
opt-in (see [Multi-table dashboards](./multi-table.md)). The annotation
store and query cache are always per-DataTable, so they're unconditionally
cleared. The presets and the annotations go once the worker has loaded the
new data, in the load's turn: a load the worker rejects for its source
options keeps them, with the rest of the table, and a load a newer load or
a clear supersedes restores nothing into the table that replaces it. A save
the table had pending, of the data being replaced, is written first.

The DuckDB-side cleanup is symmetric:

- If the new load uses a **different** `tableName`, the previous base
  table is dropped from the worker after the new one is live. Same-
  `tableName` reloads skip the drop — the loader's
  `CREATE OR REPLACE TABLE` handles the catalog conflict atomically.
  After a failed load the grid is empty, but the previous table stays in
  the worker: `bridge.query` can still read it by its name.

Practical consequence: in a single-table app, saving a filter preset on
dataset A then loading dataset B starts B with no presets. Refreshing the
browser on the same dataset still restores the saved presets via the
snapshot — the clear-then-restore order means restoration wins on the
same-`tableName` path.

`clearSession` follows the same ownership rule: it clears the
`FilterPresetManager` only when this DataTable owns it, so a multi-table
dashboard's shared presets survive when one table is wiped.

## When the data has changed

A vector column holds one value for each row, and an annotation of a row or a
cell names its row by [number](./loading-data.md#the-reserved-__rowid__-column).
On other rows they would be wrong: in a file sorted another way, each score
would stand beside another row. So a session that has any is saved with a
fingerprint of the data, and a load under the same `tableName` compares the
two:

| The data now                                             | Vector columns, and columns that read them | Annotations of rows and cells | The rest of the session |
| -------------------------------------------------------- | ------------------------------------------ | ----------------------------- | ----------------------- |
| The same rows                                            | restored                                   | restored                      | restored                |
| The same rows, and new columns                           | restored                                   | restored                      | restored                |
| The same rows, and more after them                       | held back: they are too short              | restored                      | restored                |
| Any other: a value, the order, a type, a column or a row | held back                                  | held back                     | restored                |

Expression columns are computed from the new data, unless they read a vector
column. Annotations of a column stay with it, unless the column is gone.
Filters, sorts and raw SQL on a column held back are dropped as for
[any column that is gone](#default-behavior), and no undo or redo brings the
values back.

The table opens with the new data, and one `warning` says what it lacks:

```ts
table.on('warning', ({ code, details }) => {
  if (code === 'PERSISTENCE_DATA_CHANGED') {
    // { tableName: 'customers', columns: ['churn'], annotations: 12 }
    showBanner('The file has changed. Your scores and notes belong to the earlier one.');
  }
});
```

It comes once for each change, not at every later visit. `details.columns`
names the columns held back, and `details.annotations` counts the annotations.

**Nothing is deleted.** The session as it was stays in the store, whole, as a
copy beside the table's session. When the table is given that data again, the
columns and annotations come back beside what the user has done since, and the
copy goes. The filters and sorts that named them do not come back. There is
one copy for each table: when the data changes again and the session then
holds values or annotations of its own, its copy replaces the earlier one.
[`clearSession()`](#clearing-a-session) deletes the copy with the session.

- A column whose name another one has by then stays in the copy until the name
  is free.
- When no copy can be saved, as in a full database, the stored session is left
  as it is and nothing is saved while the other data is shown:
  `isPersistenceActive()` is `false`, `details.copyError` says why, and an
  `error` event with `source: 'persistence'` comes too.
- A session saved before 0.12, or by another version of DuckDB, whose hashes
  may differ, cannot be compared. Its annotations are restored on the rows of
  their numbers, and its vector columns if the number of rows is the same; if
  it is not, they are held back. The next save gives the session a fingerprint
  of the data it is shown with.
- An older version of this library ignores the fingerprint and the copy, and
  its next save leaves both out of the session.
- The data is compared as it was loaded. `sourceOptions` that give a column
  another type make it other data. After an `UPDATE` of your own the next load
  has the file's values again, so a session that gets its first vector column
  or annotation after one is saved without a fingerprint.
- The comparison reads the table once: 15 to 50 ms for a million rows of ten
  columns in Chromium, 70 ms for five million. A session without vector
  columns and annotations is not compared.

### A vector column your app adds at every start

An app that computes a column itself, a model's score, say, adds it at every
visit. The saved session may have brought it back already, and then
`addDerivedColumn` resolves with `Column name "score" already exists`; on
changed data it is absent, and `replaceDerivedColumn` resolves with
`NOT_FOUND`. Ask which it is:

```ts
const score = { kind: 'vector', name: 'score', vectorType: 'float', values } as const;
const restored = table.state.derivedColumns.get().some(({ name }) => name === 'score');
const result = restored
  ? await table.actions.replaceDerivedColumn('score', score)
  : await table.actions.addDerivedColumn(score);
if (!result.success) console.warn(result.error);
```

Such an app can ignore the `score` in the warning, as its values are fresh.
The same goes for annotations it makes from the data, such as the findings of
a validator: `table.annotations.loadJSON(file, 'replace')` at every start
needs nothing restored.

## Annotations in a database of their own

A table's annotations are not stored in its session record. They go to a
second IndexedDB database, `dt-annotations`, under the same table name, and
are written only when they change, so that saving a sort or a column width
does not copy a million annotations again.

| Database         | Store         | Key                         | Holds                                                                                                                                                                                 |
| ---------------- | ------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dt-sessions`    | `sessions`    | `tableName`                 | The session snapshot, without its annotations, and a marker in their place: `__annotations: { format: 1, count, owner, fallback? }`.                                                  |
| `dt-annotations` | `annotations` | `tableName`                 | The head: `{ format: 1, owner, count, chunks, file, previous? }`, `file` being the `AnnotationFile` without its `annotations` array, and `previous` the earlier records a write kept. |
| `dt-annotations` | `chunks`      | `[tableName, owner, index]` | The annotations, in slices of at most 10,000 annotations or about 8 MiB.                                                                                                              |

`owner` is a token made for each write of the annotations. The session
record's marker names the record it was saved with (`owner`, `count`) and
the one it named before (`fallback`). `SessionStore.load()` strips the
marker and attaches the first of the two that it finds whole, among the
head and the records the head keeps.

**When they are written.** The store writes a table's annotations only when
they are not the annotations it last wrote or read, by a token of their
content that stays the same until they change, so a snapshot carries them
without their file being taken. A save:

1. puts the new chunks and the head in one readwrite transaction, keeping
   whole, in the head's `previous`, the records the stored session record
   may name; each chunk is put once the one before it is stored, so cloning
   a million annotations takes many short tasks;
2. only once that has committed, writes the session record naming the new
   record, with the one it named before as its `fallback`;
3. once that has committed too, drops the records the head kept, in a small
   transaction.

So the stored session record names a whole record at every point: a reload
at any point, or a write that fails, restores the last annotations that
landed, at worst older than the rest of the session. A failed annotations
write saves the session record naming the annotations it named before.

- A save after a sort, filter, width or severity-filter change writes the
  session record alone, after one small read of the head (has another tab
  written them since?), and nothing to `dt-annotations`: 0.2–0.3 ms in
  Chromium with a million annotations, where serializing and cloning them all
  took about 1.2 s (Node) before.
- A save after the annotations change takes 0.43–0.51 s at a million in
  Chromium, 100 chunks, with no task over 16 ms.
- `saveSync()`, which runs only from `destroy()` and when the page is hidden
  or unloaded, enqueues and commits all of it at once: the chunks and the
  head, keeping every record the stored head describes and deleting none, and
  the session record naming them. When another tab has written the table's
  annotations since, a second transaction has the session record take that
  tab's record as its fallback. One task of 0.32 s for a changed million. It
  covers a save under way too: when that save is writing the same
  annotations, `saveSync()` names its write rather than writing them again,
  a session record of 0–1 ms. An asynchronous save it overtakes writes
  nothing more.
- A reload restores the annotations and writes nothing back until they
  change. Reading a million took 0.37–0.8 s in Chromium, most of it one
  `getAll` of the chunks, and restoring them 0.70–0.73 s.
- A table's saves, loads and deletes run one at a time, in call order,
  whichever `SessionStore` asks for them; a `saveSync()` and a `delete()`
  stop the older asynchronous saves. `close()` lets the operations asked for
  before it end, those asked for in the same task included, then closes the
  connections; one asked for after it opens the databases again, once those
  have ended, and one still waiting for the databases to open again (another
  tab closed its connection) does nothing. So `destroy()`, which closes a
  store the table owns, never drops a save under way, nor, while the store
  is open, a `clearSession()` called just before it, and a table mounted
  again on the same name, with a store of its own, reads what those saves
  wrote.
- `loadData()` writes the save it had pending, of the data it replaces,
  asynchronously; `clearSession()` drops its pending save, the session going
  anyway. Auto-save stays off while any load or clear runs, and a load that
  a newer load or a clear supersedes restores nothing.
- Emptying the store (`table.annotations.clear()`) deletes its record at the
  next save. Until the record is deleted, the session record names it as
  dropped (`__annotationsDropped`, which `load()` strips): should the save not
  get to delete it, as when the page goes first, a later load does, unless a
  write has replaced it since. A record this version cannot attach (a newer
  format, an unreadable one, a file `loadJSON` refused), or one an older
  version's `clearSession()` left behind, stays until the table has
  annotations to write.

The chunks are there because Chromium refuses any single IndexedDB value
over 133,169,152 bytes (127 MiB), and a million annotations of about 167
bytes each pass that in one value. A chunk can reach it only with some 13 KB
an annotation in parts its size estimate cannot see, such as a `Blob` in
`metadata`.

**Two tabs.** The last tab to write a table's session wins, annotations
included: a tab whose annotations the other has replaced since writes its
own again at its next save, even one that only changes the sort. Only two
tabs writing the same table's annotations at the same moment can leave
neither restorable.

**When they are not restored.** When neither the record the session names
nor its fallback is whole, the rest of the session restores, and the table
emits a `warning` coded `PERSISTENCE_ANNOTATIONS_DROPPED`, whoever owns the
store, with `details: { tableName, reason, count? }`, `count` being how many
the session was saved with, when known:

| `reason`        | Cause                                                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'missing'`     | The session names annotations, but no record of them is there, as when another tab cleared the session meanwhile.                                                          |
| `'mismatch'`    | The table's record is another save's, which replaced both the one the session names and its fallback: two tabs wrote the same table's annotations at the same moment.      |
| `'invalid'`     | A malformed head, chunk or marker, a record of a newer format, or a file `loadJSON` refused, whose code and message are in `details.errorCode` and `details.errorMessage`. |
| `'unavailable'` | `dt-annotations` could not be read.                                                                                                                                        |

A record this version could not read (`'invalid'`, `'unavailable'`) stays,
and the session goes on naming it, until the table has annotations to write.

**Writes that fail.** The annotations have a circuit breaker of their own.
A quota error on them stops their saves at once; any other failure is
retried by the next save, and a second one in a row stops them. Each failure
until then is reported as an `error` event with `source: 'persistence'` and
`details.record: 'annotations'`. The session keeps saving, naming the last
annotations that landed, which a reload restores; `clearSession()` or a
reload starts their saves again.

**Older sessions and older versions.**

- A session saved by 0.9 or earlier holds its annotations inside the session
  record. It restores them, and the next save moves them to `dt-annotations`.
  Annotations inside a session record always win over a separate record.
- `dt-sessions` keeps its version, 1, and `SNAPSHOT_VERSION` stays 5, so a
  tab running an older version keeps its connection and keeps saving. An
  older version reading a session saved this way restores all of it but the
  annotations, which it does not look for, and an annotated filter, which it
  drops with a console warning. Once it saves that session, the record has no
  marker, and this version restores the session without the annotations too:
  export them with `toJSON()` before going back to an older version.
- When `dt-annotations` cannot be opened, annotations are saved inside the
  session record, as before.

**Custom stores.** An object of your own passed as
`persistence.sessionStore` receives whole snapshots, annotations included:
the same `annotations` file object from save to save while the annotations
do not change, and a new one once they do, where 0.9 built a new one at each
save. So does a `SessionStore` whose `save` or `saveSync` is not the
library's own, a subclass's override or a wrapper, which may copy a snapshot
after an `await`. Treat the file as read-only: it holds the annotation
store's own objects. Annotations inside the session records it returns are
restored as they are.

When [the data has changed](#when-the-data-has-changed), such a store is also
asked to `save` the earlier session under a second `tableName`, one that starts
with `__dt_held_back_`, to `load` it later, and to `delete` it. Keep it like any
other, under its name, and leave it out of a list that users see. A store that
keeps one record whatever the name is not given a second one: the earlier
session travels inside the record, as `heldBack.copy`.

## Opting out

```ts
// Disable entirely:
await createDataTable({ container, source, persistence: false });

// Disable just presets (but keep filter/sort persistence):
await createDataTable({ container, source, presets: false });

// Disable undo/redo (and its persistence):
await createDataTable({ container, source, undoRedo: false });
```

With `persistence: false`, filters and sort changes don't survive a page
reload. This is the right choice when the table mounts inside ephemeral UI
(a side panel, a modal) where restoring old state would be confusing.

## Sharing a `SessionStore` across tables

The default flow creates one `SessionStore` per `createDataTable()` call.
For multi-table dashboards, create one store up front and pass it in:

```ts
import { SessionStore } from '@jeyabbalas/data-table';

const sharedStore = new SessionStore();
await sharedStore.open();

const t1 = await createDataTable({
  container: el1,
  source: '/trips.csv',
  tableName: 'trips',
  persistence: { sessionStore: sharedStore },
});

const t2 = await createDataTable({
  container: el2,
  source: '/users.csv',
  tableName: 'users',
  persistence: { sessionStore: sharedStore },
});
```

Both tables share a single IDB connection; each keeps its own snapshot
(keyed by `tableName`). On teardown:

```ts
await t1.destroy();
await t2.destroy();
sharedStore.close(); // lets the saves under way finish, then releases the IDB connections
```

See also the [Multi-table guide](./multi-table.md) for patterns sharing
`FilterPresetManager` and coordinating events.

## Handling IndexedDB unavailability

`SessionStore.open()` returns `Promise<boolean>` — `false` when IndexedDB
isn't available, or does not open within 5 seconds, as while another tab
blocks the database. The table then works without persistence, and emits a
`warning` event, which the first listener hears though it was raised before
`createDataTable()` resolved:

```ts
table.on('warning', ({ code, message }) => {
  if (code === 'PERSISTENCE_UNAVAILABLE') {
    showBanner("Your browser is blocking local storage — session won't persist.");
  }
});
```

Common causes:

- Private / incognito browsing (Firefox in particular)
- Storage blocked by the user (Safari's Intelligent Tracking Prevention)
- Quota exceeded (unusual in practice; snapshots are small)
- Another tab that holds the database: one still open on an old release of
  this library, while something deletes or upgrades it. Close that tab and
  reload.

The table continues working; only persistence is disabled, until the page is
loaded again.

`table.isPersistenceActive()` returns `false` when persistence was opted
out, when IDB was unavailable at init, while the table shows data loaded
without a [`tableName`](#tablename-determines-the-session-key), _or_ while it
shows [changed data](#when-the-data-has-changed) whose earlier session could
not be copied. Check the `warning` event to distinguish.

## When the session is saved

The library saves by itself:

- half a second after the last change (a debounce),
- when the tab is hidden and when the page unloads
  (`visibilitychange`, `beforeunload`), if a save is pending: the write is
  committed at once, so a reload or a link followed right after a change
  keeps that change,
- in `table.destroy()`.

No method saves a running table at once. `await table.destroy()` is the only
public way to force a save, so call it before a navigation that removes the
table from the page.

`SessionStore.save(snapshot)` and `saveSync(snapshot)` write a
`SessionSnapshot` you already have, one your server kept, say, or one that
`store.load(name)` returned. The library exports no function that builds a
snapshot from a running table.

## Snapshots from elsewhere

> **Warning.** A snapshot can run code. It holds derived columns' expressions
> and raw SQL filters as SQL, which a restore runs, and presets that may hold
> some too. That SQL can read every table on the bridge and send it to any
> address the page may reach. Restore only snapshots that your own app wrote,
> from a place only it can write to.

The library's own sessions qualify: they are in the browser's IndexedDB, which
only pages of your origin can write. A snapshot from your server, through a
`SessionStore` of your own or `applySnapshot`, is as safe as the check of who
may store one there. Do not take one from a link, an upload or another user;
to share a view, share a [filter preset](./filter-presets.md), whose import
refuses raw SQL.

A restore checks what is data: a filter's values are quoted, and a sort whose
direction is neither `'asc'` nor `'desc'` is left out. The expressions and raw
filters are SQL by design, and run as they are.

## Clearing a session

To wipe the persisted snapshot and reset the in-memory state in one call:

```ts
await table.clearSession();
```

Effect:

- IDB records for `tableName` deleted, the session's and its annotations'
  head and chunks (if persistence enabled), and the copy of an earlier session
  that [changed data](#when-the-data-has-changed) held back; a save still
  pending is dropped
- Filters, sort, column layout, derived columns reset
- Undo/redo stacks cleared
- Query cache flushed
- Annotations cleared
- Filter presets cleared **only when the manager is owned by this table**
  (i.e. you didn't pass a shared `presets: { manager }`)
- The DuckDB table is **not** dropped — its rows remain queryable via
  `bridge.query()` until the next `loadData()` (or `destroy()` on a
  shared bridge) evicts it, with the temporary table of its annotated
  rows. Use `bridge.dropTable(tableName)` to release that worker memory
  immediately if you need to. The derived
  columns' VIEW and helper tables are dropped, and `derivedChange` fires
  when there were any.
- A `loadData()` still in flight when `clearSession()` is called fires no
  `loadComplete`, and the snapshot saved under its `tableName` is deleted
  too. If it is downloading a URL, the download stops. If the worker is at
  it, it lands first, and it is its table that is emptied.
- `clearSession()` and `destroy()` called one after the other, as a "reset
  and close" button does, still delete the session and its annotations, and
  `clearSession()` resolves: the in-memory state goes with the table. It
  rejects with `DestroyedError`, the session left, when the delete did not
  run: the store had to open the databases again for it (another tab had
  closed its connection), which the close refuses. It also rejects when a
  `loadData()` without a `tableName`, or one that a newer `loadData()` had
  superseded, landed its table first.

After `clearSession()`, the table is fresh. Call `loadData()` to re-populate
it (or pass a new `source` and mount a new table).

To manually delete a snapshot without touching the running table:

```ts
import { SessionStore } from '@jeyabbalas/data-table';

const store = new SessionStore();
await store.open();
await store.delete('trips');
await store.close?.();
```

## Listing stored sessions

```ts
const names = await sharedStore.list();
console.log(names); // ['trips', 'users', …]
```

Useful for debugging, or for showing the user a "previous sessions" picker.
The copies kept of sessions whose [data has changed](#when-the-data-has-changed)
are left out; `store.delete(name)` deletes a table's copy with its session.

## Date serialization

All `Date` objects in filter values are wrapped as `{ __date__: ISO8601 }`
before storage, and unwrapped on restore. If you're writing custom code that
round-trips filters through JSON — a custom backend, a URL state encoder —
use `serializeFilter` / `deserializeFilter` from `@jeyabbalas/data-table`
so the wrapping stays consistent. `deserializeFilter` also reads the `null`
that JSON makes of an open end (`Infinity`, in a "greater than" filter) as
that open end. `JSON.stringify` throws on a `bigint`, which only a filter
added in code can hold: write its digits as text.

## Recipes

### Per-user session key

Prefix `tableName` with a user identifier so sessions don't collide across
logged-in users:

```ts
const tableName = `user-${userId}-trips`;
await createDataTable({ container, source, tableName });
```

### Clear all persisted sessions

```ts
const store = new SessionStore();
await store.open();
for (const name of await store.list()) {
  await store.delete(name);
}
```

### React unmount with persistence flush

```tsx
useEffect(() => {
  let cancelled = false;
  let table: DataTable | null = null;
  (async () => {
    const t = await createDataTable({ container: containerRef.current!, source });
    if (cancelled) {
      await t.destroy();
      return;
    }
    table = t;
  })();
  return () => {
    cancelled = true;
    table?.destroy(); // flushes session
  };
}, [source]);
```

## Gotchas

- **Two tables with the same `tableName` overwrite each other's sessions.** Pick unique names, or share the store and accept the overwrite.
- **Two tabs of the same app race on the IDB row.** Two browser tabs that mount a table with the same `tableName` against the same `dt-sessions` database both open their own `SessionStore` and write debounced snapshots. There is no cross-tab coordination (no `BroadcastChannel`, no IDB observer): whichever tab's debounced save lands second wins, and the other tab's most-recent edits are lost on reload. Practical mitigations: scope `tableName` per-tab (e.g. include a tab id or session id), avoid sharing the same `tableName` across tabs that are likely to be edited concurrently, or accept last-writer-wins as the documented contract. A future Phase-9-or-later release may add `BroadcastChannel` coordination; until then, treat IDB session state as single-writer. Annotations follow the same rule: a tab whose annotations the other has replaced since writes its own again at its next save. Two tabs writing the same table's annotations at the same moment can leave neither restorable, which the next reload reports as `PERSISTENCE_ANNOTATIONS_DROPPED` (`'mismatch'`).
- **`SessionStore` is a thin IDB wrapper — it never throws.** On failure (closed DB, blocked storage) it resolves with `null` / `false`. Check return values and listen for `warning`.
- **`saveSync()` requires the DB to already be open.** It's a no-op until after `await store.open()` resolves. The library opens the DB during `createDataTable()` init.
- **Snapshot size grows with derived vectors.** A vector column takes 9 to 13 bytes a value in the session record, about 13 MB for a million rows, once however many undo steps share it. Each version of its values that an undo step still has is stored too. Use expression columns when possible; otherwise, accept the cost.
- **A record has a largest size.** Chromium stores at most 133,169,152 bytes in one value, which some ten million vector values fill. A save past that fails, and is reported once, as an `error` event with `source: 'persistence'` and the code `SAVE_FAILED` (`The serialized keys and/or value are too large …`). The last session that landed stays. Saving starts again once the derived columns change or the undo history is cleared (`table.actions.getUndoManager()?.clear()`): a vector column you remove stays in the record while an undo step can bring it back.
- **IDB quotas vary by browser.** Safari is stingiest. Prune old sessions if you mount many. When a save trips `QuotaExceededError`, AutoSave latches a one-shot circuit-breaker: the consumer's `onError` (or the facade's `error` event with `source: 'persistence'`) fires exactly once for that quota episode, and subsequent state mutations skip the save attempt. Calling `table.clearSession()` (which deletes the snapshot) re-arms the breaker — saves resume on the next debounce tick. A quota error on the annotations alone (`details.record: 'annotations'`) stops only their saves: see [Annotations in a database of their own](#annotations-in-a-database-of-their-own).
- **Private browsing silently fails.** No error, no exception — just a `warning` event. Your UI should handle the no-persist case gracefully.
- **Session restore happens _after_ data load.** Filters/sort don't apply during the load progress stage; they snap into place on `loadComplete`.
- **A snapshot that cannot be read is skipped.** If a `SessionStore` hands back a snapshot whose fields are malformed, the load logs `[data-table] Could not restore the saved session; loading without it` to the console and goes ahead with the fresh state, rather than rejecting.
- **Snapshot version is bound to the library version.** `coerceLoadedSnapshot` rejects any snapshot whose `version` is not in `[1, SNAPSHOT_VERSION]`. Future-version blobs (e.g., a snapshot written by a newer library, then read by a downgraded build) load as `null`; the table boots fresh. Pre-1.0 has no migration framework — earlier versions load only by luck of optional-field absence. Treat the snapshot as bound to the major library version.

## Related

- Multi-table: [Multi-table dashboards](./multi-table.md) for shared-store patterns
- Troubleshooting: [IndexedDB persistence failing](../troubleshooting.md)
- API reference: [`persistence` option](../api-reference.md#createdatatable), [`SessionStore`](../api-reference.md#sessionstore)
- Source: `src/persistence/SessionStore.ts`, `src/persistence/annotationPersistence.ts`, `src/persistence/types.ts`, `src/persistence/AutoSave.ts`
