---
'@jeyabbalas/data-table': patch
---

The table starts in Next.js and Nuxt apps, and every button works in apps built with Vite 5 and 6.

**Fixed**

- The table starts in Next.js 14, 15 and 16 and in Nuxt 3 and 4. The app built, and then showed a blank page or no table, because the page asked for the library's worker at a wrong address. An app that copies the worker to `public/` and passes `bridgeOptions.workerUrl`, as the guides told you to, keeps working. You can take both out: see [Next.js](https://github.com/jeyabbalas/data-table/blob/main/docs/integrations/nextjs.md#an-app-set-up-for-0101-or-older) and [Nuxt](https://github.com/jeyabbalas/data-table/blob/main/docs/integrations/nuxt.md#an-app-set-up-for-0101-or-older). The dev server of Nuxt 3 needs one setting, which the Nuxt guide shows.
- In apps built with Vite 5 or 6, the Expression and Presets buttons, the "+" that adds a column and the edit button of a derived column open their dialogs. They did nothing.
- These four dialogs no longer open late over another one, when you click something else while the first is still loading. The last click wins. A second click on Presets during that time no longer cancels the first.

**Added**

- `@jeyabbalas/data-table/worker`, the script of the library's worker under a name that does not change. Rollup, esbuild and Bun leave the worker out of your build, and the table does not start until you add it. The [new guide](https://github.com/jeyabbalas/data-table/blob/main/docs/integrations/rollup-esbuild-bun.md) shows two ways.

**Changed**

- When the code of one of these four dialogs cannot be downloaded, the table says so to screen readers and emits an `error` event with the code `CHUNK_LOAD_FAILED`, as the value inspector does. `error.details.panel` is `sqlFilterModal`, `presetPanel`, `derivedModal` or `derivedEditPanel`. It was an unhandled rejection.
- The published stylesheet has no comments and no spare whitespace: 9.0 kB compressed instead of 23.6. Its rules, its order and the values of the `--dt-*` variables are the same.
