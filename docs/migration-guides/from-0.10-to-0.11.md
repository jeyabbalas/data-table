# Migration: v0.10 → v0.11

> `0.11` no longer runs SQL out of a preset file unless the app allows it,
> gives TypeScript's `nodenext` apps the library's types, and leaves the page
> around the table its own `color-scheme`.
> Most integrations upgrade with a version bump. An app whose users import
> presets with SQL expressions, that compiles under `node16` or `nodenext`,
> that has no `color-scheme` of its own but a dark mode, or that recolors one
> of the table's filled buttons needs a look.

**Released:** with `0.11.0` — see the [CHANGELOG](../../CHANGELOG.md) for the date.
**Affected versions:** from `v0.10.*`
**Migration difficulty:** trivial for most projects; a decision where users
import presets that hold SQL expressions.

## Summary

These changes can break an integration:

1. An import refuses a filter preset that holds a raw SQL filter, unless the
   app allows it. Presets already saved keep loading.
2. Under `"moduleResolution": "node16"` or `"nodenext"`, every type of the
   library was `any`. The types now arrive, and `tsc` can report mistakes it
   had let through.
3. The library's stylesheet no longer sets `color-scheme` on the page. A page
   that relied on it to turn dark has to declare its own.
4. The filled buttons take a selector with the element, such as
   `button.dt-export-btn`, to recolor one of them.

Nothing changes in what is stored: a session or a preset saved by `0.10`
loads in `0.11`, and the reverse.

## Breaking changes

### 1. An import refuses presets that hold raw SQL

**What changed.** `FilterPresetManager.importFromJSON(json)` and the Import
button of the Presets panel refuse a preset that holds a `raw-sql` filter, the
kind the Expression button makes. The preset is refused as a whole; the others
in the file are imported. The result names it in `errors` and counts it in the
new `rawSQLRefused`, and the panel says so to the user. Before, both imported
it.

Presets that are already in the table keep loading, raw SQL included: those of
a saved session, those your code passes to `loadPresets()`, and those users
save from an expression of their own.

**Who is affected.** Apps whose users export presets with SQL expressions and
import them again, or whose code calls `importFromJSON` with such a file or a
`?preset=` link.

**Why.** SQL is a program. DuckDB can open a web address from inside a query,
so a preset file, or a link that carries one, could read the whole table in
the browser of whoever opened it and send it to a server of its author's,
behind a chip that says "status is active".

**Before**

```ts
manager.importFromJSON(json); // imported raw SQL filters too
await createDataTable({ container, source }); // the Import button as well
```

**After**

```ts
const { imported, errors, rawSQLRefused = 0 } = manager.importFromJSON(json);
if (rawSQLRefused > 0) console.warn('Holds SQL, not imported:', errors);
```

Only where every file that can reach the import was written by your own users
or your own server:

```ts
manager.importFromJSON(json, { allowRawSQL: true });
await createDataTable({ container, source, presets: { allowRawSQL: true } });
```

> **Warning.** With `allowRawSQL: true`, whoever writes a preset file can run
> code in your users' browsers. Never set it for a link, an upload or an
> attachment that can come from someone else. Read
> [Allowing raw SQL](../guides/filter-presets.md#allowing-raw-sql) first.

**Automated migration.** `N/A — manual review required because only you know
who writes the files.` Grep for `importFromJSON`.

### 2. `node16` and `nodenext` builds get the library's types

**What changed.** The library's declaration files import each other with their
extensions (`from './DataTable.js'`). TypeScript's `node16` and `nodenext`
resolution finds no relative import without one, so there every type of the
library was `any`, and with `skipLibCheck` nothing said so. The types under
`"moduleResolution": "bundler"` are the same as before.

**Who is affected.** Projects whose `tsconfig.json` has `"module"` or
`"moduleResolution"` set to `node16`, `node18`, `node20` or `nodenext`. Their
code did not change, but `tsc` now checks it against the library, and may
report errors in calls it had let through. Nothing changes at runtime.

**Why.** A wrong option name or a method that does not exist compiled there,
and the editor had nothing to complete.

**Before**

```ts
// moduleResolution: nodenext
const table = await createDataTable({ container: '#table' }); // compiled: any
table.actions.addFilter({ type: 'nope' }); // compiled: any
```

**After**

```ts
const container = document.getElementById('table')!;
const table = await createDataTable({ container });
table.actions.addFilter({ type: 'null', column: 'deleted_at' });
```

**Automated migration.** `N/A — manual review required because each error is a
call to correct.` Run `tsc --noEmit`. A `declare module '@jeyabbalas/data-table'`
or a cast written to work around the missing types can go.

### 3. The page keeps its own `color-scheme`

**What changed.** The stylesheet set `color-scheme` on `:root`: `light`, or
`dark` on a dark system. It now sets it on the table's own elements: the
table, its dialogs, panels and popovers. They look as before.

**Who is affected.** Pages with no `color-scheme` of their own, on a system in
dark mode. The library had turned them dark: the canvas behind the page, text
without a color, scrollbars, and controls without styles. They are now as they
are without the library, which is light. Pages that declare a `color-scheme`
keep theirs, where the library's could win before.

**Why.** Importing a table's stylesheet should not repaint the page. One that
set only a white background got white text on it.

**Before**

```css
/* Nothing: the library's stylesheet made the page follow the system. */
```

**After**

```css
:root {
  color-scheme: light dark; /* follow the system; or `dark` */
}
```

**Automated migration.** `None — add the rule if the page has a dark mode.`
Look at the page, not at the table, on a system in dark mode. Controls you
style with the library's `--dt-*` colors need it too.

### 4. Recoloring one filled button takes `button.`

**What changed.** The fill of the Apply, Save, Create and Download buttons is
set on `button.dt-…`, which outweighs a selector of one class. Only the
background is: a border, a text color or a hover state of yours applies as
before.

**Who is affected.** Stylesheets that change the background of one of
`.dt-filter-field-apply`, `.dt-filter-preset-save-btn`,
`.dt-sql-filter-modal-apply`, `.dt-derived-modal-create` or `.dt-export-btn`
with that class alone. A theme that sets `--dt-primary` is not affected.

**Why.** Tailwind's reset up to 3.4.1, among others, makes every
`[type='button']` transparent. In an app that loads it after the library's
stylesheet, these buttons were white text on white.

**Before**

```css
.dt-export-btn {
  background: #10b981;
}
```

**After**

```css
button.dt-export-btn {
  background: #10b981;
}
```

**Automated migration.** Mechanical: grep your stylesheets for the five
classes, and write `button` before each that sets a background.

## Other behaviour changes

- **A regex filter in the panel waits for DuckDB.** Apply has DuckDB read the
  pattern, and shows DuckDB's reason when it refuses one. `(?i)smith` and
  other RE2 syntax that JavaScript lacks can now be applied, and a pattern
  only JavaScript reads is refused before it fails the table's queries. A test
  that applies a regex and looks at once has to wait for the filter.
- **Category charts underline nothing for a regex filter.** For contains,
  starts with and ends with, they ignore case, as the filter does.
- **A saved sort whose direction is neither `'asc'` nor `'desc'` is left out**
  when a session or a preset is restored. Code without types that sorts by
  `'DESC'` still sorts descending, but no longer finds that sort after a
  reload: pass `'desc'`.
- **`Strings` has three more keys**, all under `presets`:
  `importRawSQLRefused`, `duplicateName` and `holdsRawSQL`. A `messages`
  option without them shows them in English; an object you typed as the whole
  `Strings` needs them to compile.
- **No `.d.ts.map` files.** They pointed at source files that the package does
  not contain.

## Verification checklist

- [ ] `npm install @jeyabbalas/data-table@0.11` in the target project.
- [ ] `tsc --noEmit` passes, under `node16` or `nodenext` above all.
- [ ] Decided, for each `importFromJSON` and for the Import button, whether
      the files can come from someone else. Where they can, `allowRawSQL` is
      off.
- [ ] Manual smoke test: on a system in dark mode, the page around the table
      looks right, and so do the Apply, Save, Create and Download buttons if
      you recolored one.

## See also

- [CHANGELOG entry for v0.11](../../CHANGELOG.md)
- [Migration guides index](./README.md)
- [Filter presets — presets from other people](../guides/filter-presets.md#presets-from-other-people)
- [Theming — native form-control chrome](../guides/theming.md#native-form-control-chrome)
