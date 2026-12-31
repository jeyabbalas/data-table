#!/usr/bin/env node
/**
 * check-apps.mjs
 *
 * Installs the packed library in small apps, as a user would, builds each
 * app for production, serves it and opens it in Chromium. Each must show
 * rows, and open the dialogs whose code loads on first use. Nothing else
 * runs the library through another project's bundler: a build of the library
 * can pass every test here, and still not start in Next.js.
 *
 * Usage (after `npm run build`, and `npx playwright install chromium`):
 *   npm run check:apps                 # all of them, at once
 *   npm run check:apps -- vite5 next   # some of them
 *
 * The apps are in `tests/apps`. They have no package.json there, and no
 * lockfile: Dependabot reads every one in the repository, and would report
 * what an old Vite depends on for as long as it is tested here. The versions
 * are below instead, and `BEFORE` holds what they depend on still: npm
 * installs nothing published after it. Move both now and then, and `BEFORE`
 * when npm finds no version of a peer dependency that package.json asks for.
 *
 * It needs the network: npm's registry, and the CDNs the page itself takes
 * DuckDB from.
 */

import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BEFORE = '2026-12-29';

const vite = {
  source: 'vite',
  build: ['vite', 'build'],
  serve: (port) => ['vite', 'preview', '--strictPort', '--port', port],
  derivedColumn: true,
};
const APPS = {
  vite5: { ...vite, dependencies: { vite: '5.4.21' } },
  vite8: { ...vite, dependencies: { vite: '8.4.6' } },
  next: {
    source: 'next',
    dependencies: {
      next: '16.5.3',
      react: '19.3.1',
      'react-dom': '19.3.1',
      typescript: '7.1.2',
      '@types/node': '26.6.12',
      '@types/react': '19.3.4',
      '@types/react-dom': '19.3.0',
    },
    build: ['next', 'build'],
    serve: (port) => ['next', 'start', '-p', port],
  },
  nuxt: {
    source: 'nuxt',
    dependencies: { nuxt: '4.7.1', vue: '3.5.48', 'vue-router': '5.7.7' },
    build: ['nuxi', 'build'],
    serve: (port) => ['nuxi', 'preview', '--port', port],
  },
};

/** The buttons whose dialog is in a chunk of its own, loaded by the first click. */
const DIALOGS = {
  Expression: '.dt-filter-expression-btn',
  Presets: '.dt-filter-presets-btn',
  'add column': '.dt-add-column-btn',
};
const EDIT_DIALOG = { 'edit derived column': '.dt-derived-icon-btn' };

const env = { ...process.env, CI: '1', NEXT_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1' };

/** The process groups still running, to stop when this process ends early. */
const running = new Set();
const kill = (child) => {
  running.delete(child);
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // It has ended by itself.
  }
};
process.on('exit', () => running.forEach(kill));
process.on('SIGINT', () => process.exit(130));

/** Start a command, in a process group of its own, collecting what it prints. */
function start(cwd, command, args) {
  const child = spawn(command, args, { cwd, env, detached: true });
  running.add(child);
  child.output = '';
  child.stdout.on('data', (data) => (child.output += data));
  child.stderr.on('data', (data) => (child.output += data));
  child.ended = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      running.delete(child);
      resolve(code);
    });
  });
  return child;
}

/** Run a command to its end, and return what it printed. */
async function run(cwd, command, args) {
  const child = start(cwd, command, args);
  const code = await child.ended;
  if (code === 0) return child.output;
  const tail = child.output.trim().split('\n').slice(-40).join('\n');
  throw new Error(`\`${[command, ...args].join(' ')}\` exited with ${code}:\n${tail}`);
}

/** A port that nothing listens on. */
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return String(port);
}

/** Copy the app out of the repository, with a package.json and data, and install it. */
async function install(name, app, dir, tarball) {
  await cp(join(ROOT, 'tests/apps', app.source), dir, { recursive: true });
  const { peerDependencies } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name,
      private: true,
      type: 'module',
      dependencies: {
        ...peerDependencies,
        ...app.dependencies,
        '@jeyabbalas/data-table': `file:${tarball}`,
      },
    }),
  );
  const rows = Array.from({ length: 50 }, (_, i) => `${i},${i % 2 ? 'cash' : 'card'},${i * 1.5}`);
  await mkdir(join(dir, 'public/data'), { recursive: true });
  await writeFile(join(dir, 'public/data/trips.csv'), `id,payment,fare\n${rows.join('\n')}\n`);
  const flags = ['--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'];
  await run(dir, 'npm', ['install', `--before=${BEFORE}`, ...flags]);
}

/** Wait until the app's server answers. */
async function answers(url, server) {
  let code;
  void server.ended.then((ended) => (code = ended));
  for (let i = 0; i < 240; i++) {
    if (code !== undefined) throw new Error(`the server exited with ${code}:\n${server.output}`);
    const answered = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (answered) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`the server did not answer within a minute:\n${server.output}`);
}

/** Open the app, wait for a row, and open each dialog. */
async function open(browser, app, url) {
  const page = await browser.newPage();
  const messages = [];
  page.on('console', (message) => messages.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => messages.push(`pageerror: ${error.message}`));
  let doing = 'waiting for a row';
  try {
    await page.goto(url);
    await page.locator('.dt-body [role=gridcell]').first().waitFor({ timeout: 60_000 });
    const dialog = page.locator('[role=dialog]:visible').first();
    for (const [name, button] of Object.entries({
      ...DIALOGS,
      ...(app.derivedColumn ? EDIT_DIALOG : {}),
    })) {
      doing = `opening the dialog of the ${name} button`;
      await page.locator(button).first().click({ timeout: 15_000 });
      await dialog.waitFor({ timeout: 15_000 });
      // Escape closes a dialog once the focus is in it, a moment after it shows.
      await page.locator('[role=dialog]:focus-within').waitFor({ timeout: 15_000 });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
    }
  } catch (error) {
    const console = messages.length > 0 ? messages.join('\n') : '(nothing)';
    throw new Error(`${doing}: ${error.message}\nThe page's console:\n${console}`, {
      cause: error,
    });
  } finally {
    await page.close();
  }
}

async function check(name, browser, work, tarball) {
  const app = APPS[name];
  const dir = join(work, name);
  const bin = ([command, ...args]) => [join(dir, 'node_modules/.bin', command), args];
  await install(name, app, dir, tarball);
  await run(dir, ...bin(app.build));
  const port = await freePort();
  const server = start(dir, ...bin(app.serve(port)));
  try {
    const url = `http://localhost:${port}/`;
    await answers(url, server);
    await open(browser, app, url);
  } finally {
    kill(server);
  }
}

const names = process.argv.slice(2);
const unknown = names.filter((name) => !(name in APPS));
if (unknown.length > 0) {
  console.error(`No app named ${unknown.join(', ')}. There are ${Object.keys(APPS).join(', ')}.`);
  process.exit(2);
}
if (!existsSync(join(ROOT, 'dist/data-table.js'))) {
  console.error('dist/ is missing. Run `npm run build` first.');
  process.exit(2);
}

const work = await mkdtemp(join(tmpdir(), 'data-table-apps-'));
const browser = await chromium.launch();
let failed = 0;
try {
  const packed = await run(ROOT, 'npm', [
    ...['pack', '--ignore-scripts', '--json'],
    ...['--pack-destination', work],
  ]);
  const tarball = join(work, JSON.parse(packed)[0].filename);
  await Promise.all(
    (names.length > 0 ? names : Object.keys(APPS)).map(async (name) => {
      const began = Date.now();
      try {
        await check(name, browser, work, tarball);
        console.log(`✓ ${name} (${Math.round((Date.now() - began) / 1000)} s)`);
      } catch (error) {
        failed += 1;
        console.error(`✗ ${name}: ${error.message}\n`);
      }
    }),
  );
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true, maxRetries: 5 });
}
if (failed > 0) process.exit(1);
console.log('\ncheck-apps: every app starts.');
