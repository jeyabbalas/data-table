/**
 * @vitest-environment jsdom
 *
 * A `FilterPresetManager` several tables share holds one list, and each
 * table saves a copy of it with its own session. A table restored later, or
 * with an older copy, adds what the list lacks and takes nothing from it.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { createDataTable, FilterPresetManager, SessionStore, type DataTable } from '@/index';
import type { FilterPreset } from '@/index';
import {
  deleteDatabase,
  plant,
  rawSession,
  schema,
  sessionSnapshot,
} from '../helpers/sessionDatabases';

beforeAll(() => {
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

function makeBridge(tableName: string): WorkerBridge {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue([]),
    loadData: vi.fn().mockResolvedValue({ tableName, rowCount: 0, schema }),
    exportToBuffer: vi.fn().mockResolvedValue(new Uint8Array()),
    clearQueryCache: vi.fn(),
    terminate: vi.fn(),
    isInitialized: vi.fn().mockReturnValue(true),
  } as unknown as WorkerBridge;
}

/** A page: the presets its tables share, or, without any, each table's own. */
async function openPage(presets?: FilterPresetManager) {
  const store = new SessionStore();
  await store.open();
  const tables: DataTable[] = [];
  return {
    async mount(tableName: string): Promise<DataTable> {
      const table = await createDataTable({
        container: document.body.appendChild(document.createElement('div')),
        source: 'id,name\n',
        tableName,
        bridge: makeBridge(tableName),
        persistence: { sessionStore: store },
        presets: presets ? { manager: presets } : true,
        visualizations: false,
      });
      tables.push(table);
      return table;
    },
    async leave(): Promise<void> {
      for (const table of tables) await table.destroy();
      store.close();
    },
  };
}

const names = (manager: FilterPresetManager) => manager.getPresets().map((preset) => preset.name);
const savedNames = async (tableName: string) =>
  ((await rawSession(tableName))?.['filterPresets'] as FilterPreset[] | undefined)?.map(
    (preset) => preset.name,
  );
const preset = (id: string, name: string, updatedAt: number): FilterPreset => ({
  id,
  name,
  filters: [{ type: 'not-null', column: 'id' }],
  createdAt: 0,
  updatedAt,
});
const plantPresets = (tableName: string, filterPresets: FilterPreset[]) =>
  plant('dt-sessions', sessionSnapshot({ tableName, filterPresets }));

beforeEach(async () => {
  await deleteDatabase('dt-sessions');
  await deleteDatabase('dt-annotations');
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('presets several tables share', () => {
  it('saved while one table was away stay when both are back', async () => {
    // Both tables, and a preset; then a page with one of them, and another.
    let presets = new FilterPresetManager();
    let page = await openPage(presets);
    await page.mount('a');
    await page.mount('b');
    presets.save('P1', []);
    await page.leave();
    presets = new FilterPresetManager();
    page = await openPage(presets);
    await page.mount('a');
    presets.save('P2', []);
    await page.leave();
    expect(await savedNames('a')).toEqual(['P1', 'P2']);
    expect(await savedNames('b')).toEqual(['P1']);

    presets = new FilterPresetManager();
    page = await openPage(presets);
    const a = await page.mount('a');
    await page.mount('b');
    expect(names(presets)).toEqual(['P1', 'P2']);
    a.actions.setSort([{ column: 'id', direction: 'asc' }]);
    await page.leave();
    expect(await savedNames('a')).toEqual(['P1', 'P2']);
  });

  it('deleted on this page do not come back with a table mounted later', async () => {
    await plantPresets('a', [preset('1', 'old', 1), preset('2', 'kept', 1)]);
    await plantPresets('b', [preset('1', 'old', 1), preset('2', 'kept', 1)]);
    const presets = new FilterPresetManager();
    const page = await openPage(presets);
    await page.mount('a');
    presets.delete('1');
    presets.save('new', []);
    const b = await page.mount('b');
    expect(names(presets)).toEqual(['kept', 'new']);
    b.actions.setSort([{ column: 'id', direction: 'asc' }]);
    await page.leave();
    expect(await savedNames('b')).toEqual(['kept', 'new']);
  });

  it('take the version changed last, whichever table is restored last', async () => {
    await plantPresets('newer', [preset('1', 'Renamed', 20), preset('2', 'Two', 10)]);
    await plantPresets('older', [preset('1', 'One', 10), preset('2', 'Two again', 20)]);
    for (const order of [
      ['newer', 'older'],
      ['older', 'newer'],
    ]) {
      const presets = new FilterPresetManager();
      const page = await openPage(presets);
      for (const tableName of order) await page.mount(tableName);
      expect(presets.getPresets()).toMatchObject([
        { id: '1', name: 'Renamed' },
        { id: '2', name: 'Two again' },
      ]);
      await page.leave();
      await plantPresets('newer', [preset('1', 'Renamed', 20), preset('2', 'Two', 10)]);
      await plantPresets('older', [preset('1', 'One', 10), preset('2', 'Two again', 20)]);
    }
  });

  it('an app saves at each start do not add up', async () => {
    for (let visit = 0; visit < 3; visit++) {
      const presets = new FilterPresetManager();
      presets.save('Ours', []);
      const page = await openPage(presets);
      const a = await page.mount('a');
      expect(names(presets)).toEqual(['Ours']);
      a.actions.setSort([{ column: 'id', direction: visit % 2 ? 'asc' : 'desc' }]);
      await page.leave();
      expect(await savedNames('a')).toEqual(['Ours']);
    }
  });
});

describe('presets of a table’s own', () => {
  it('are those of the session it restores', async () => {
    await plantPresets('a', [preset('1', 'A', 20)]);
    await plantPresets('b', [preset('1', 'B', 10)]);
    const page = await openPage();
    const table = await page.mount('a');
    table.actions.setSort([{ column: 'id', direction: 'asc' }]);
    vi.mocked(table.bridge.loadData).mockResolvedValue({
      tableName: 'b',
      rowCount: 0,
      schema,
      columns: [],
    } as never);
    await table.loadData('id,name\n', { tableName: 'b' });
    table.actions.setSort([{ column: 'id', direction: 'desc' }]);
    await page.leave();
    expect(await savedNames('a')).toEqual(['A']);
    expect(await savedNames('b')).toEqual(['B']);
  });
});
