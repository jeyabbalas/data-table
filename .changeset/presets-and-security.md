---
"@jeyabbalas/data-table": minor
---

Presets from a file or a link can no longer run SQL in your users' browsers unless you allow it, and TypeScript's nodenext apps get the library's types.

**Changed (breaking)**

- `importFromJSON` and the Import button of the Presets panel refuse a filter preset that holds a raw SQL filter, the kind the Expression button makes. DuckDB can open a web address from inside a query, so a preset file or a `?preset=` link could read the whole table and send it elsewhere. The other presets of the file are imported, and the panel says what it refused. Presets that are already saved keep loading.
- Under TypeScript's `node16` and `nodenext` resolution, every type of the library was `any`. Its types now arrive there, so `tsc` can report mistakes it had let through. Nothing changes under `bundler`, or at runtime.
- The stylesheet no longer sets `color-scheme` on your page, only on the table, its dialogs, panels and popovers. On a dark system it had turned the page around the table dark, scrollbars and text included. If your page has a dark mode and declares no `color-scheme`, declare one.
- To recolor one of the Apply, Save, Create and Download buttons, write the element too, as in `button.dt-export-btn`. Themes that set `--dt-primary` are not affected.

**Migration**

- [Raw SQL in imported presets](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#1-an-import-refuses-presets-that-hold-raw-sql): pass `{ allowRawSQL: true }` to `importFromJSON`, or `presets: { allowRawSQL: true }` for the Import button. Whoever writes such a file can then run code in your users' browsers, so do it only where your own users or your own server wrote every file.
- [`node16` and `nodenext`](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#2-node16-and-nodenext-builds-get-the-librarys-types): run `tsc --noEmit`, and correct the calls it reports.
- [`color-scheme`](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#3-the-page-keeps-its-own-color-scheme): add `:root { color-scheme: light dark; }` to a page that follows the system.
- [The filled buttons](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#4-recoloring-one-filled-button-takes-button): write `button.dt-export-btn` in place of `.dt-export-btn`.

**Added**

- `allowRawSQL`, in the options of `importFromJSON` and in `presets`, and `rawSQLRefused` in the result of an import: how many presets it refused for their SQL.
- The Presets panel says which presets hold an SQL expression, and the title of an expression filter's chip shows its SQL, whatever its label says.
- `--dt-color-scheme`, the `color-scheme` of the table's own elements. It changes with the colors.
- `SECURITY.md` says how to report a vulnerability.

**Changed**

- Apply on a regex filter waits for DuckDB to read the pattern, and shows DuckDB's reason when it refuses one. A test of yours that applies a regex and looks at once has to wait for the filter.
- Category charts underline nothing for a regex filter. For contains, starts with and ends with they ignore case, as the filter does.
- `Strings` has three more keys, `presets.importRawSQLRefused`, `presets.duplicateName` and `presets.holdsRawSQL`. A `messages` option without them shows them in English.

**Fixed**

- A regex such as `^(a+)+$` no longer freezes the page: only DuckDB runs it, in its worker.
- The filter panel takes the regexes DuckDB takes, `(?i)smith` among them, and refuses those it cannot read. It checked them by JavaScript's rules, and some it let through failed every query of the table.
- Saving a preset under a name another one has says so, in the panel. It did nothing, and threw an uncaught error.
- When you type Japanese or Chinese, the `Enter` that accepts a word no longer saves the preset or applies the filter. In Safari, the extract panel and the value inspector took it too.
- The direction of a sort in a saved session or a preset no longer reaches DuckDB as it was stored: any text there ran as SQL. A sort whose direction is neither `'asc'` nor `'desc'` is left out.
- Apply, Save, Create and Download keep their fill in an app that loads Tailwind up to 3.4.1, or another reset of `[type='button']`, after the library's stylesheet. They were white on white.
