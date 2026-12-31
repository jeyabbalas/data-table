# Theming

Every colour, spacing value, and z-index used by `@jeyabbalas/data-table`
reads from a CSS custom property. Override the ones you care about on
`:root` (or on one table's container) and the table picks up the change
without a rebuild. A colour needs one more selector, for tables with a
forced colour scheme: see [Global override](#global-override).

Two tokens are the exception: `--dt-row-height` and `--dt-header-height`
are written by the library from the `rowHeight` / `headerHeight` options and
cannot be overridden in CSS. See [Sizing](#sizing).

This guide is the authoritative reference — both for the full `--dt-*`
variable list and for the dark-mode / per-instance scoping model.

## You'll learn how to

- Override the library's theme globally or per instance
- Drive dark mode via OS preference, per-instance attribute, or a runtime API
- Understand the z-index stacking ladder and how to interleave host-app layers
- Widen floating panels, and know which two sizing tokens are options rather than CSS

## Prerequisites

- Read: [Quick start](../../README.md#quick-start), [API reference — `colorScheme` option](../api-reference.md#createdatatable)
- Runnable example: [`examples/06-custom-theme`](../../examples/06-custom-theme/)

## Minimal example

```css
/* theme.css — loaded after the library's stylesheet */
:root,
[data-dt-color-scheme] {
  --dt-primary: #10b981;
}

:root {
  --dt-radius: 4px;
}
```

```ts
import '@jeyabbalas/data-table/styles';
import './theme.css';
```

That's it. The table picks up the overrides through the normal CSS cascade
— no JavaScript involvement, no rebuild.

## How scoping works

Light-mode values are declared on `:root`:

```css
:root {
  --dt-primary: #2563eb;
  --dt-bg: #ffffff;
  /* … */
}
```

Every element of the table inherits from `:root` — including body-portalled
modals (export dialog, derived-column editor, SQL filter editor, CodeMirror
autocomplete) because they too descend from `<html>`.

A table with a forced scheme (`colorScheme: 'light'` or `'dark'`) is the
exception. It and its modals carry a `data-dt-color-scheme` attribute, and
the library declares every colour again on elements that have it. What an
element declares beats what it inherits, so a colour set on `:root` alone
does not reach that table.

### Global override

Set colours on both selectors, in a stylesheet that loads after the
library's (the two weigh the same, so the later one wins):

```css
:root,
[data-dt-color-scheme] {
  --dt-primary: #10b981;
}
```

That reaches every table and every modal, in every scheme. For another value
in the dark, add it where the library does, in the two places that
[Dark mode](#dark-mode) describes;
[`examples/06-custom-theme`](../../examples/06-custom-theme/) holds a
complete theme.

Sizes, fonts and z-indices do not change with the scheme, so `:root` is
enough for them:

```css
:root {
  --dt-radius: 4px;
  --dt-panel-width: 420px;
}
```

### Per-instance override

Give the container a class, and name the elements inside it that carry a
forced scheme:

```html
<div id="my-table" class="mint-theme" style="height: 600px"></div>

<style>
  .mint-theme,
  .mint-theme [data-dt-color-scheme] {
    --dt-primary: #10b981;
  }
</style>
```

An inline `container.style.setProperty('--dt-primary', '#10b981')` does the
same for a table that follows the OS (`colorScheme: 'auto'`), and nothing for
one with a forced scheme.

Two things keep the page's colours:

- **Dialogs.** The SQL filter, derived-column and export dialogs, the value
  inspector and the popovers mount on `<body>`, outside the container. Theme
  them with the global override.
- **Tints.** `--dt-primary-alpha-10` to `-50`, `--dt-accent-soft`,
  `--dt-neutral-soft` and `--dt-error-soft` are mixed from their base colour
  on `:root`. Set them beside the colour if you want them to match. A table
  with a forced scheme mixes them again from its own colours.

Don't redeclare the library's variables on `.dt-root`: it misses the "+"
button and the dialogs, which are outside it, and shadows `:root` overrides
for everything inside the table.

## Dark mode

Light is the default. Dark mode has two triggers:

1. **OS preference** (`@media (prefers-color-scheme: dark)`). Applies under
   `:root` automatically — unless a subtree explicitly opts out via
   `data-dt-color-scheme="light"`.
2. **Explicit per-instance** (`data-dt-color-scheme="dark"` attribute).
   Applies regardless of OS preference. Overrides OS-light to force dark.

The `data-dt-color-scheme` attribute is set by `createDataTable()` on the
`.dt-root` element and copied onto body-portalled modal hosts so portalled
chrome stays in sync.

### Setting the scheme from JavaScript

```ts
// At construction:
await createDataTable({ container, source, colorScheme: 'dark' });

// At runtime:
table.setColorScheme('dark'); // force dark
table.setColorScheme('light'); // force light
table.setColorScheme('auto'); // clear override, follow OS
```

`getColorScheme()` returns the currently-applied scheme. `setColorScheme`
throws `ConfigurationError` if passed anything other than `'light' | 'dark'
| 'auto'`.

### Native form-control chrome

The browser draws carets, selection highlights, autofill and scrollbars
after the CSS `color-scheme` property. The library sets it on its own
elements only: the table, its dialogs, panels and popovers. They take it from
the `--dt-color-scheme` token (`light` or `dark`), which changes with the
colours.

Your page keeps its own `color-scheme`. If the page has a dark mode, declare
it there; without it, the page's scrollbars and unstyled controls stay light
on a dark system:

```css
:root {
  color-scheme: light dark; /* follow the system; or `light`, or `dark` */
}
```

Up to 0.10 the library's stylesheet set `color-scheme` on `:root`, and so
turned the whole page dark on a dark system.

## The complete variable reference

<!-- dt-vars:start -->

Every CSS custom property the library reads. All default to light-mode
values declared on `:root`; dark-mode variants apply automatically under
`prefers-color-scheme: dark` (unless the instance carries
`data-dt-color-scheme="light"`) and unconditionally under
`data-dt-color-scheme="dark"`.

### Palette

| Variable                | Role                                                                                                                              | Light default | Dark default |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------ |
| `--dt-color-scheme`     | The `color-scheme` of the table's own elements: `light` or `dark`. See [Native form-control chrome](#native-form-control-chrome). | `light`       | `dark`       |
| `--dt-primary`          | Accent colour for focused UI, buttons, sort indicators.                                                                           | `#2563eb`     | `#60a5fa`    |
| `--dt-primary-hover`    | Hover state for `--dt-primary`.                                                                                                   | `#1d4ed8`     | `#93c5fd`    |
| `--dt-primary-light`    | Light wash behind active rows / filters.                                                                                          | `#eff6ff`     | `#1e3a5f`    |
| `--dt-primary-lighter`  | Lighter wash for selected-row backgrounds.                                                                                        | `#dbeafe`     | `#1e40af`    |
| `--dt-primary-alpha-10` | 10% alpha of `--dt-primary` (derived via `color-mix`).                                                                            | —             | —            |
| `--dt-primary-alpha-20` | 20% alpha of `--dt-primary`.                                                                                                      | —             | —            |
| `--dt-primary-alpha-30` | 30% alpha of `--dt-primary`.                                                                                                      | —             | —            |
| `--dt-primary-alpha-50` | 50% alpha of `--dt-primary`.                                                                                                      | —             | —            |
| `--dt-accent`           | Secondary accent (null bars, warning chrome).                                                                                     | `#f59e0b`     | `#fbbf24`    |
| `--dt-accent-hover`     | Hover state for `--dt-accent`.                                                                                                    | `#d97706`     | `#f59e0b`    |
| `--dt-accent-soft`      | Soft translucent version of `--dt-accent` (derived).                                                                              | —             | —            |
| `--dt-neutral`          | Neutral slate for ValueCounts "Other" category.                                                                                   | `#94a3b8`     | `#64748b`    |
| `--dt-neutral-hover`    | Hover state for `--dt-neutral`.                                                                                                   | `#64748b`     | `#94a3b8`    |
| `--dt-neutral-soft`     | Soft translucent version of `--dt-neutral` (derived).                                                                             | —             | —            |
| `--dt-success`          | Success indicator colour (validated SQL, etc.).                                                                                   | `#15803d`     | `#4ade80`    |

The four `--dt-primary-alpha-*` and the three `*-soft` tokens are computed
from their base tokens via `color-mix()`, on `:root` and on every element with
a `data-dt-color-scheme`. Overriding the base there, as in
[Global override](#global-override), cascades to all derivatives
automatically — you don't need to redeclare them. If you do, set them on the
same two selectors.

### Surfaces

| Variable            | Role                                           | Light default     | Dark default      |
| ------------------- | ---------------------------------------------- | ----------------- | ----------------- |
| `--dt-bg`           | Primary table background.                      | `#ffffff`         | `#111827`         |
| `--dt-bg-secondary` | Secondary background (header, filter bar).     | `#f9fafb`         | `#1f2937`         |
| `--dt-bg-tertiary`  | Tertiary background (hover rows, input fills). | `#f3f4f6`         | `#374151`         |
| `--dt-border`       | Primary border colour.                         | `#e5e7eb`         | `#374151`         |
| `--dt-border-light` | Subtle border for nested components.           | `#f3f4f6`         | `#1f2937`         |
| `--dt-backdrop`     | Modal scrim (semi-transparent).                | `rgba(0,0,0,0.4)` | `rgba(0,0,0,0.6)` |

### Text & icons

| Variable              | Role                                  | Light default | Dark default |
| --------------------- | ------------------------------------- | ------------- | ------------ |
| `--dt-text`           | Default text colour.                  | `#111827`     | `#f9fafb`    |
| `--dt-text-secondary` | Secondary / caption text.             | `#374151`     | `#d1d5db`    |
| `--dt-text-tertiary`  | Tertiary / placeholder text.          | `#4b5563`     | `#b8bfc9`    |
| `--dt-arrow-default`  | Idle colour for sort / expand icons.  | `#6b7280`     | `#9ca3af`    |
| `--dt-arrow-hover`    | Hover colour for sort / expand icons. | `#4b5563`     | `#d1d5db`    |

### Error / validation

| Variable                 | Role                                        | Light default | Dark default |
| ------------------------ | ------------------------------------------- | ------------- | ------------ |
| `--dt-error`             | Base error colour.                          | `#dc2626`     | `#f87171`    |
| `--dt-error-dark`        | Darker error accent (button hover, text).   | `#dc2626`     | `#dc2626`    |
| `--dt-error-darker`      | Strongest error accent.                     | `#b91c1c`     | `#b91c1c`    |
| `--dt-error-soft`        | Soft translucent error wash (derived).      | —             | —            |
| `--dt-error-bg`          | Error surface background (banners, panels). | `#fef2f2`     | `#451a1a`    |
| `--dt-error-border-soft` | Soft border for error banners.              | `#fecaca`     | `#7f1d1d`    |
| `--dt-error-text-strong` | Strong error text for dark-mode legibility. | `#7f1d1d`     | `#fca5a5`    |
| `--dt-on-error`          | Foreground on error-coloured surfaces.      | `#ffffff`     | `#ffffff`    |

### Sizing

| Variable               | Default | Role                                                              |
| ---------------------- | ------: | ----------------------------------------------------------------- |
| `--dt-header-height`   | `120px` | Column header area height. **Set via the `headerHeight` option.** |
| `--dt-row-height`      |  `32px` | Virtual-scroller row height. **Set via the `rowHeight` option.**  |
| `--dt-col-width`       | `200px` | Width of a loading row's placeholder cell. Not the column width.  |
| `--dt-scrollbar-width` |  `17px` | No visible effect: the table measures the body's scrollbar.       |
| `--dt-panel-width`     | `320px` | Filter and preset panel width. The derived-edit panel is `360px`. |
| `--dt-radius`          |   `8px` | Default border radius.                                            |
| `--dt-radius-sm`       |   `4px` | Small border radius (buttons, chips).                             |

**`--dt-row-height` and `--dt-header-height` are outputs, not inputs.** The
library writes both onto `.dt-root` as inline declarations from the
`rowHeight` and `headerHeight` options, so overriding them in your own CSS
has no effect — the inline value wins. Change them through the options:

```ts
await createDataTable({ container, source, rowHeight: 28, headerHeight: 104 });
```

The precedence runs this way because the row height is also the virtual
scroller's scroll arithmetic — which rows exist, where the viewport sits, how
tall the scrollable content is — and that runs in JS, where a stylesheet value
is not visible. If CSS could move the row height on its own the scroller would
carry on measuring in the old unit, including dynamically through a media
query it never observes. Publishing the option as a token instead keeps the
one number in one place: `.dt-row`'s height and the `line-height` that centres
text in stretched cells both follow whatever the scroller is using.

The rest of the table is ordinary CSS and overrides normally.

**A column's width includes its padding and border.** Header cells and body
cells are `box-sizing: border-box`, so the width in `columnWidths` (150 px, or
168 px for a nested or JSON column, unless set with `setColumnWidth` or a
resize) is the space the column takes, on any page, with or without a global
`box-sizing` reset. The same goes for a row's height and `rowHeight`.
Restyling the padding of `.dt-cell` or `.dt-col-header` changes how much text
fits, not where columns fall. Don't set their `box-sizing` back to
`content-box`: the header, the body, pinned columns and keyboard navigation
all place columns by adding widths up, and they only agree while each column
takes exactly its width. A column is never drawn narrower than 50 px, the
resize minimum, which leaves room for its padding and border (25 px at the
default font size); a smaller width set through `setColumnWidth` is drawn
50 px wide.

These tokens size the table's _contents_. They are not how you size the table
itself: the mount container's height comes from your own CSS, is mandatory,
and is what drives virtualization — the scroller renders roughly
`⌈containerHeight / rowHeight⌉ + 10` rows, so an unbounded container silently
renders every row up to the scroller's 15,000,000 px height cap (~468,750
rows at the default `rowHeight`). See
[Sizing the container](../../README.md#sizing-the-container).

### Typography

| Variable            | Default         | Role                                    |
| ------------------- | --------------- | --------------------------------------- |
| `--dt-font-family`  | system-ui stack | Font family for all library chrome.     |
| `--dt-font-size`    | `0.875rem`      | Base font size.                         |
| `--dt-font-size-sm` | `0.75rem`       | Small font size (filter chips, hints).  |
| `--dt-font-size-xs` | `0.7rem`        | Extra-small font size (stats captions). |

### Effects

| Variable          | Default                                | Role                                      |
| ----------------- | -------------------------------------- | ----------------------------------------- |
| `--dt-transition` | `0.15s ease`                           | Shared transition timing.                 |
| `--dt-shadow-sm`  | `rgba(0,0,0,0.06)` / `rgba(0,0,0,0.4)` | Small elevation shadow.                   |
| `--dt-shadow-md`  | `rgba(0,0,0,0.12)` / `rgba(0,0,0,0.5)` | Medium elevation shadow (panels, modals). |

### Syntax highlighting

| Variable             | Role                               | Light default | Dark default |
| -------------------- | ---------------------------------- | ------------- | ------------ |
| `--dt-syntax-string` | String literals in the SQL editor. | `#15803d`     | `#4ade80`    |
| `--dt-syntax-type`   | Type keywords in the SQL editor.   | `#9333ea`     | `#c084fc`    |

### Stacking ladder

Every `z-index` in the library goes through a `--dt-z-*` variable, so you
can interleave your own layers without hunting through the stylesheet.

| Variable                    | Default | Layer                                                                                                                |
| --------------------------- | ------: | -------------------------------------------------------------------------------------------------------------------- |
| `--dt-z-table-body`         |     `1` | Table body cells (focused cells, resize handle).                                                                     |
| `--dt-z-pinned-col`         |    `20` | Sticky pinned-column base; JS adds per-pin offsets.                                                                  |
| `--dt-z-header`             |    `21` | Column header row + hidden-columns gutter.                                                                           |
| `--dt-z-action-panel`       |    `30` | Per-column action panel popovers (reserved).                                                                         |
| `--dt-z-filter-bar`         |    `40` | Filter bar at the top of the table.                                                                                  |
| `--dt-z-floating-panel`     |    `50` | In-page panels (filter, preset, derived-edit, value inspector, extract, drop indicator).                             |
| `--dt-z-annotation-popover` |    `55` | Annotation popover (sits between floating panels and the autocomplete tooltip).                                      |
| `--dt-z-col-tooltip`        |    `56` | Column-header tooltip popover (one above the annotation popover so a column with both renders the tooltip in front). |
| `--dt-z-autocomplete`       |    `60` | CodeMirror autocomplete tooltip (portalled to `<body>`).                                                             |
| `--dt-z-modal`              |  `1000` | Full-screen modals + backdrops.                                                                                      |
| `--dt-z-modal-stack-step`   |     `2` | Step added per stacked modal/panel so simultaneously-open dialogs layer predictably.                                 |

Simultaneously-open modals or panels receive `--dt-z-{modal,floating-panel}

- stackIndex \* --dt-z-modal-stack-step`. Gaps are ≥ 10 so you can slot
  host-app UI between layers:

```css
:root {
  --dt-z-modal: 5000;
  --dt-z-autocomplete: 4900;
  --dt-z-floating-panel: 4800;
}
```

Pinned-column stacking is computed as `--dt-z-pinned-col + pinOrderOffset`,
so overriding `--dt-z-pinned-col` shifts the whole pinned group together.

### Annotations

Palette used by the row / cell / column-header annotation overlays and the
annotation popover. Each severity has a `fg` (text), `bg` (tint) and `bdr`
(stripe / underline / pill border) token. Override any of them to match a
host-app design system; the library reads them through `var()` so there's
no rebuild step.

| Variable                           | Role                                                                                                                                       | Light default | Dark default |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------- | ------------ |
| `--dt-annotation-error-fg`         | Error-severity text on tinted surfaces.                                                                                                    | `#7a0b14`     | `#fca5a5`    |
| `--dt-annotation-error-bg`         | Error-severity surface tint (rows, cells, headers, pills).                                                                                 | `#fde2e5`     | `#451a1a`    |
| `--dt-annotation-error-bdr`        | Error-severity accent (cell left-border, header underline, pill border).                                                                   | `#d34551`     | `#dc2626`    |
| `--dt-annotation-warning-fg`       | Warning-severity text on tinted surfaces.                                                                                                  | `#7a4a00`     | `#fcd34d`    |
| `--dt-annotation-warning-bg`       | Warning-severity surface tint.                                                                                                             | `#fff0cc`     | `#3f2d0a`    |
| `--dt-annotation-warning-bdr`      | Warning-severity accent.                                                                                                                   | `#d89b1b`     | `#d89b1b`    |
| `--dt-annotation-info-fg`          | Info-severity text on tinted surfaces.                                                                                                     | `#003e66`     | `#93c5fd`    |
| `--dt-annotation-info-bg`          | Info-severity surface tint.                                                                                                                | `#d6ecfa`     | `#0f2a44`    |
| `--dt-annotation-info-bdr`         | Info-severity accent.                                                                                                                      | `#2687c7`     | `#2687c7`    |
| `--dt-annotation-error-bg-hover`   | Hover surface for error-tinted cells. Derived from `-bg` + `-bdr` via `color-mix`; overriding the base tokens flows through automatically. | —             | —            |
| `--dt-annotation-warning-bg-hover` | Hover surface for warning-tinted cells. Derived from `-bg` + `-bdr`.                                                                       | —             | —            |
| `--dt-annotation-info-bg-hover`    | Hover surface for info-tinted cells. Derived from `-bg` + `-bdr`.                                                                          | —             | —            |

### Internal

| Variable                 | Role                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `--dt-stylesheet-loaded` | Library-internal marker used by `createDataTable()` to warn when the stylesheet import is missing. Do not override. |

<!-- dt-vars:end -->

## Stylesheet detection

If you forget to import `@jeyabbalas/data-table/styles`, the library checks
the computed value of `--dt-stylesheet-loaded` and emits a `warning` event
once per page:

```ts
table.on('warning', ({ code }) => {
  if (code === 'STYLESHEET_MISSING') {
    console.warn(
      'Import @jeyabbalas/data-table/styles (or the CSS file) to render the UI properly.',
    );
  }
});
```

That's the mechanism; don't override `--dt-stylesheet-loaded` yourself.

## Multiple tables with different themes

Each table has its own scheme:

```ts
await createDataTable({
  container: el1, // <div class="trips">
  source,
  colorScheme: 'dark', // table A always dark
});

await createDataTable({
  container: el2, // <div class="users">
  source,
  colorScheme: 'light', // table B always light
});
```

and its own colours, through a class on its container:

```css
.trips,
.trips [data-dt-color-scheme] {
  --dt-primary: #10b981;
}

.users,
.users [data-dt-color-scheme] {
  --dt-primary: #f97316;
}
```

Modals portalled to `<body>` copy the owning table's `data-dt-color-scheme`
attribute on open, so an export dialog opened from the dark table stays
dark even if the page root is light. They do not copy its colours: both
tables' dialogs show the page's `--dt-primary`.

## Recipes

### Brand tokens via CSS custom properties you already have

```css
:root {
  --brand-primary: #10b981;
  --brand-danger: #f97316;
}

/* after the library's stylesheet */
:root,
[data-dt-color-scheme] {
  --dt-primary: var(--brand-primary);
  --dt-error: var(--brand-danger);
}
```

### Raise the modal layer above your app's dialog

```css
:root {
  --dt-z-modal: 5000; /* above your own modal layer */
  --dt-z-autocomplete: 4900;
  --dt-z-floating-panel: 4800;
}
```

### Taller rows

Row and header heights are options, not CSS (see [Sizing](#sizing)):

```ts
await createDataTable({
  container,
  source,
  rowHeight: 48,
  headerHeight: 160, // gives visualizations more vertical room
});
```

### Disable visualizations' colour palette without rewriting each one

Set `--dt-accent` and `--dt-neutral` to greyscale variants; the built-in
visualizations read those tokens rather than hard-coded colours.

## Gotchas

- **A colour set on `:root` alone misses tables with a forced scheme.** Set it on `:root, [data-dt-color-scheme]`, after the library's stylesheet: see [Global override](#global-override).
- **Don't redeclare `--dt-*` on `.dt-root`.** That misses the "+" button and the dialogs, and shadows `:root` overrides for every element inside the table. Use a class on the container for per-instance differences: see [Per-instance override](#per-instance-override).
- **The page's text alignment, case, spacing and slant stop at the table.** A page that centers its text does not center the table's. To do that on purpose, set it on the table, in a stylesheet that loads after the library's: `.dt-root { text-align: center; }`.
- **Dark mode has two trigger systems.** `prefers-color-scheme: dark` _and_ `[data-dt-color-scheme="dark"]`. The attribute wins when explicitly set. To follow OS again, call `setColorScheme('auto')`.
- **`color-scheme` changes with the scheme, on the table's own elements.** Native form controls (inputs, scrollbars) use it. The page around the table keeps its own: see [Native form-control chrome](#native-form-control-chrome).
- **The filled buttons take `button.` to recolour.** Apply, Save, Create and Download get their fill from `button.dt-…`, so that a reset such as Tailwind's up to 3.4.1, which makes every `[type='button']` transparent, does not empty them. `--dt-primary` changes all of them; for one alone, write the element too: `button.dt-export-btn { background-color: #10b981; }`. The five are `dt-filter-field-apply`, `dt-filter-preset-save-btn`, `dt-sql-filter-modal-apply`, `dt-derived-modal-create` and `dt-export-btn`.
- **Z-indices have gaps of ≥ 10 intentionally.** Don't set them contiguously — leave room for host-app layers.
- **`--dt-stylesheet-loaded` is an internal sentinel.** Overriding it silences the warning even when the real stylesheet isn't loaded. Don't.
- **Per-instance panel width.** `--dt-panel-width` is read by JS (for edge clamping) via `getComputedStyle(...).offsetWidth`, so an override takes effect immediately.
- **`--dt-row-height` is not the table's height, and is not yours to set.** It is written from the `rowHeight` option (as is `--dt-header-height` from `headerHeight`), so a stylesheet override of either is a no-op — see [Sizing](#sizing). Neither is the table's own height: the mount container's height is your own CSS, is mandatory, and is what caps how many rows get queried and rendered. An unbounded container defeats virtualization and says nothing about it. See [Sizing the container](../../README.md#sizing-the-container).

## Related

- Events: [Events guide — `warning` event, `STYLESHEET_MISSING` code](./events.md)
- Multi-table: [Multi-table dashboards](./multi-table.md) for per-instance scheme propagation
- Troubleshooting: [Stylesheet missing warning](../troubleshooting.md)
- API reference: [`colorScheme` option](../api-reference.md#createdatatable), [`setColorScheme` method](../api-reference.md#datatable-interface)
- Source: `src/styles/01-variables.css`, `src/core/stylesheet.ts`, `src/core/ModalHost.ts`
