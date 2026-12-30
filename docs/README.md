# Documentation

Deep-dive documentation for [`@jeyabbalas/data-table`](../README.md). Start with
the top-level README for installation and a quick-start; come here when you
need a walkthrough, a reference, or a troubleshooting playbook.

## Start here

- [Quick start](../README.md#quick-start) — mount a table in ~10 lines
- [Sizing the container](../README.md#sizing-the-container) — the mount container must have a bounded height; it is what makes virtualization work, and nothing errors when it is missing
- [Runnable examples](../examples/README.md) — fourteen focused single-feature examples, browsable from the demo via `npm run dev`
- [AGENTS.md](../AGENTS.md) — coding-agent orientation: capability matrix, clarifying-question checklist, canonical snippets, pitfalls

## Reference

- [API reference](./api-reference.md) — curated narrative: every option, event, action, error code, filter shape, derived-column type
- [Generated API reference](./api/README.md) — exhaustive signatures auto-generated from source JSDoc (regenerate via `npm run docs:api`)
- [Glossary](./glossary.md) — alphabetical index of domain terms with cross-links to the relevant guide or concept doc
- [Troubleshooting](./troubleshooting.md) — every error code and the common-issue FAQs, with fix snippets
- [Performance](./performance.md) — architectural limits, self-benchmarking methodology

## Guides (task-oriented)

- [Loading data](./guides/loading-data.md) — File / URL / Blob / ArrayBuffer, format detection, progress; nested (list, struct, map) and JSON columns
- [Filters](./guides/filters.md) — eight filter types, programmatic construction, matching nested values, serialization
- [Derived columns](./guides/derived-columns.md) — SQL-expression and pre-computed vector columns, dependency-aware replacement, nested fields as columns
- [Annotations](./guides/annotations.md) — programmatic row/column/cell overlays, severity tiers, popover, JSON round-trip, `F8` navigation, the annotated-rows filter, a million annotations
- [Column-header tooltips](./guides/column-header-tooltips.md) — structured popover for column metadata, XSS-safe by construction
- [Events](./guides/events.md) — event catalog, lifecycle ordering, error discrimination
- [Visualizations](./guides/visualizations.md) — built-ins and custom class registration
- [Stats panels](./guides/stats-panels.md) — replace the column-header `.dt-col-stats` slot with your own rendering and DuckDB queries
- [SQL editor primitives](./guides/sql-editor-primitives.md) — assemble a CodeMirror SQL editor outside the data table; live or literal schema, theming control, function-list customization
- [Session persistence](./guides/session-persistence.md) — IndexedDB lifecycle, annotations in a database of their own, sync-save, custom store
- [Theming](./guides/theming.md) — complete `--dt-*` CSS variable reference, dark mode, per-instance overrides
- [Internationalization (i18n)](./guides/i18n.md) — `Strings` interface, `DeepPartial` overrides, function-typed strings
- [Accessibility](./guides/accessibility.md) — keyboard map, ARIA surface, the value inspector's dialog and tree, annotation navigation and its announcements, screen-reader testing recipes
- [Multi-table dashboards](./guides/multi-table.md) — shared presets and storage across instances
- [CSP and offline deployments](./guides/csp-and-offline.md) — custom worker factory, self-hosted WASM
- [Filter presets](./guides/filter-presets.md) — save / load / export / import JSON

## Concepts (deep dives)

- [Architecture](./concepts/architecture.md) — signals, worker bridge, crossfilter coordinator, virtual scroller, modal host
- [State model](./concepts/state-model.md) — `TableState` field inventory, subscription patterns, undo snapshots

## Integrations

### Frameworks

- [React](./integrations/react.md)
- [Vue](./integrations/vue.md)
- [Svelte](./integrations/svelte.md)
- [Solid](./integrations/solid.md)
- [Next.js](./integrations/nextjs.md)
- [Nuxt](./integrations/nuxt.md)

### Bundlers and CDN

- [Vite](./integrations/vite.md)
- [Webpack](./integrations/webpack.md)
- [Rollup, esbuild and Bun](./integrations/rollup-esbuild-bun.md)
- [CDN (no-build)](./integrations/cdn.md)

## Release info

- [CHANGELOG](../CHANGELOG.md) — release notes, newest first, generated from changesets
- [Migration guides](./migration-guides/README.md) — step-by-step upgrade paths for releases that contain breaking changes

---

## Finding things fast

- **"What does option `X` do?"** → [API reference](./api-reference.md).
- **"What's the error code `Y`?"** → [Troubleshooting](./troubleshooting.md).
- **"The table renders every row / the tab freezes on a big file."** → [Sizing the container](../README.md#sizing-the-container), then [Architecture § Virtual scroller](./concepts/architecture.md#virtual-scroller).
- **"How do I do `Z`?"** → start in [Guides](#guides-task-oriented). Each guide links back to the API reference for type signatures.
- **"I'm an AI agent writing code against this library."** → [AGENTS.md](../AGENTS.md) first, then this index.

Documentation source lives alongside the code. Corrections and additions are
welcome — open an issue or PR at the repo root.
