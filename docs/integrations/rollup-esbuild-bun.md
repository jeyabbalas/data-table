# Rollup, esbuild and Bun

These bundlers build the library like any other package, and leave out one
file: the script of its Web Worker. The build passes, and then the table does
not start. The browser gets a 404 for `assets/worker-<hash>.js`, and
`createDataTable()` rejects with a `WorkerInitError` coded `WORKER_CRASHED`,
"The worker script failed to load". Put the file there yourself, in one of
two ways. (Vite, webpack, Rspack, Next.js and Nuxt emit it by themselves.)

## Copy the worker beside your bundle

Copy the script into an `assets/` folder beside your bundled JavaScript,
after each build:

```json
{
  "scripts": {
    "build": "esbuild src/main.js --bundle --format=esm --splitting --outdir=dist",
    "postbuild": "mkdir -p dist/assets && cp node_modules/@jeyabbalas/data-table/dist/assets/worker-*.js dist/assets/"
  }
}
```

`npm run build` runs `postbuild` after it. With the other two, only the
`build` line differs: `rollup -c`, or
`bun build src/main.js --splitting --outdir=dist` (`bun run build` runs
`postbuild` too).

- The library looks for the file at `./assets/`, from the output file that
  holds the library's code. If your bundler writes its chunks to a folder of
  their own, `assets/` goes in that folder.
- The file belongs to its version of the library, and its name changes with
  its code. Copy it at every build, as above, rather than once by hand.
- The output has to be ES modules, as it is in the commands above: the
  library finds the file through `import.meta.url`.

## Or give it a name of your own

The package also exports the script as `@jeyabbalas/data-table/worker`, from
0.10.2 on. Its name does not change, so it can be an entry of its own in your
bundler's configuration, or a file you copy to any place on your site. Pass
its URL as `bridgeOptions.workerUrl`:

```ts
const table = await createDataTable({
  container: document.getElementById('my-table')!,
  source: '/data/trips.csv',
  bridgeOptions: { workerUrl: new URL('./dt-worker.js', import.meta.url) },
});
```

As an entry, with esbuild:

```sh
esbuild main=src/main.js dt-worker=@jeyabbalas/data-table/worker \
  --bundle --format=esm --splitting --outdir=dist
```

With Rollup, and `@rollup/plugin-node-resolve` among its plugins:

```js
// rollup.config.js
export default {
  input: { main: 'src/main.js', 'dt-worker': '@jeyabbalas/data-table/worker' },
  // …
};
```

As a copy, with Bun or any other tool:

```sh
cp node_modules/@jeyabbalas/data-table/dist/worker.js dist/dt-worker.js
```

The script imports nothing, so it runs from wherever you put it on the page's
own origin. A browser starts no worker from another origin: for that, see
[CSP and offline](../guides/csp-and-offline.md#serving-the-librarys-worker-script-yourself).

## The stylesheet

`import '@jeyabbalas/data-table/styles'` makes esbuild and Bun write a CSS
file beside the bundle, `main.css` for `main.js`. Rollup needs a plugin for
it, such as `rollup-plugin-css-only`. Link the file in your page: without it
the table has no styles, and nothing bounds its height.

`#my-table` is your markup, and it needs a bounded height. See
[Sizing the container](../../README.md#sizing-the-container).

## Leaving CodeMirror out

See [Skipping CodeMirror](../../README.md#skipping-codemirror), which has the
setting for each of the three.

## Related

- CSP / offline: [CSP and offline guide](../guides/csp-and-offline.md)
- Vite: [Vite integration](./vite.md)
- Webpack: [Webpack integration](./webpack.md)
