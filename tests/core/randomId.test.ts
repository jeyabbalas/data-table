import { afterEach, describe, expect, it, vi } from 'vitest';
import { StateActions } from '@/core/Actions';
import { nextInstanceId, resolveInstanceId } from '@/core/instanceId';
import { randomId } from '@/core/randomId';
import { createTableState } from '@/core/State';
import { FilterPresetManager } from '@/filters/FilterPresets';
import type { WorkerBridge } from '@/data/WorkerBridge';
import type { RawSQLFilter } from '@/filters/FilterTypes';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** `crypto` as a page on plain `http://` has it: no `randomUUID`, no `subtle`. */
function onAnInsecurePage(): void {
  const { getRandomValues } = crypto;
  vi.stubGlobal('crypto', { getRandomValues: getRandomValues.bind(crypto) });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('randomId', () => {
  it("is the browser's own UUID where it makes one", () => {
    const uuid = '11111111-2222-4333-8444-555555555555';
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(uuid);
    expect(randomId()).toBe(uuid);
  });

  it('is a version 4 UUID on a page without crypto.randomUUID, another each time', () => {
    onAnInsecurePage();
    expect('randomUUID' in crypto).toBe(false);
    const ids = Array.from({ length: 1_000 }, () => randomId());
    for (const id of ids) expect(id).toMatch(UUID_V4);
    expect(new Set(ids).size).toBe(1_000);
  });

  it('writes every random byte, and sets only the version and variant bits', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array) => bytes.map((_, i) => (bytes[i] = i)),
    });
    expect(randomId()).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f');
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(0xff) });
    expect(randomId()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  });
});

describe('ids on a page without crypto.randomUUID', () => {
  it("names a table's elements", () => {
    onAnInsecurePage();
    expect(nextInstanceId()).toMatch(/^t\d+-[0-9a-f]{4}$/);
    expect(resolveInstanceId('mine')).toMatch(/^mine-[0-9a-f]{4}$/);
  });

  it('names a raw SQL filter', () => {
    onAnInsecurePage();
    const state = createTableState();
    const bridge = { clearQueryCache: () => {} } as unknown as WorkerBridge;
    const id = new StateActions(state, bridge).addRawSQLFilter('price > 1');
    expect(id).toMatch(UUID_V4);
    const [filter] = state.filters.get() as RawSQLFilter[];
    expect(filter).toMatchObject({ id, column: `__raw_sql_${id}__` });
  });

  it('names a filter preset, saved or imported', () => {
    onAnInsecurePage();
    const manager = new FilterPresetManager();
    const saved = manager.save('Cheap', [{ type: 'range', column: 'price', min: 0, max: 9 }]);
    expect(saved.id).toMatch(UUID_V4);

    const other = new FilterPresetManager();
    other.importFromJSON(manager.exportToJSON());
    const [imported] = other.presets.get();
    expect(imported).toMatchObject({ name: 'Cheap' });
    expect(imported!.id).toMatch(UUID_V4);
  });
});
