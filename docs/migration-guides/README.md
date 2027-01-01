# Migration guides

Dedicated upgrade guides for breaking changes between versions of
`@jeyabbalas/data-table`. Purely additive releases are documented in
[CHANGELOG.md](../../CHANGELOG.md) only; any change that requires consumers to
edit their integration code gets a migration guide here.

## Rule of thumb

- **CHANGELOG entry only** — new options, new events, new exports, internal
  refactors, bug fixes, deprecation _warnings_ (old API still works).
- **Migration guide (here) plus CHANGELOG entry** — renamed or removed options,
  changed event payloads, removed exports, behavioural changes that break
  existing code.

## Naming convention

One file per minor-or-major upgrade, named `from-<from>-to-<to>.md`
(e.g. `from-0.1-to-0.2.md`, `from-0.x-to-1.0.md`). Patch releases don't get
their own guide — they're strictly backwards-compatible.

Start new guides by copying [`_TEMPLATE.md`](./_TEMPLATE.md).

## Available migrations

| From    | To      | Released      | Guide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------- | ------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.5`  | `v0.6`  | see CHANGELOG | [`from-0.5-to-0.6.md`](./from-0.5-to-0.6.md) — ARIA grid moves to `.dt-grid`; `role="cell"` → `role="gridcell"`                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `v0.8`  | `v0.9`  | see CHANGELOG | [`from-0.8-to-0.9.md`](./from-0.8-to-0.9.md) — five breaking changes: nested and `TIME_NS` columns get types of their own; new `getColumnValues` forms; replace a self-hosted worker and, offline, serve DuckDB's `json` extension; exports write ISO 8601 dates; `VisualizationFactory` removed                                                                                                                                                                                                                                                                  |
| `v0.9`  | `v0.10` | see CHANGELOG | [`from-0.9-to-0.10.md`](./from-0.9-to-0.10.md) — `Filter` gains `AnnotatedFilter`; `getByCell` is the exact intersection; `loadJSON('replace')` fires `cleared` then `added`, payloads gain `annotations` / `previous`; `loadJSON` refuses repeated ids; `update` keeps `severity` / `message` given as `undefined`; the popover's cap; annotations in their own database; `onLoadIssue`'s second issue                                                                                                                                                           |
| `v0.10` | `v0.11` | see CHANGELOG | [`from-0.10-to-0.11.md`](./from-0.10-to-0.11.md) — an import refuses presets that hold raw SQL; `node16` and `nodenext` builds get the library's types; the page keeps its own `color-scheme`; recoloring one filled button takes `button.`                                                                                                                                                                                                                                                                                                                       |
| `v0.11` | `v0.12` | see CHANGELOG | [`from-0.11-to-0.12.md`](./from-0.11-to-0.12.md) — dates in an uncertain order load as text; CSV and JSON column types follow from every row; an uneven CSV keeps all its rows, and `csv.skip: 0` is honored; a failing query is an `error` event; filters that cannot run are dropped; `isPersistenceActive()` is `false` without IndexedDB; vector columns and annotations do not come back on other rows; exported files hold numbers without an apostrophe, no hidden columns, and intervals as text in Parquet; an `integer` vector column refuses fractions |

Pre-`v0.5` breaking changes were tracked per review phase rather than per
version; those guides are the `phase-*.md` files in this directory.

## See also

- [Documentation index](../README.md)
- [CHANGELOG](../../CHANGELOG.md)
