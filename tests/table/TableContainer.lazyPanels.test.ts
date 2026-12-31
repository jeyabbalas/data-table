/**
 * @vitest-environment jsdom
 *
 * The derived-column edit panel, the add-column dialog, the SQL filter
 * dialog and the preset panel are lazy chunks, as the value inspector and
 * the extract panel are (`TableContainer.inspectorOpen` and
 * `TableContainer.lazyRetry` test those two). While a chunk loads, the panel
 * asked for last is the one that opens, alone; a chunk that does not load is
 * said in the live region and handed to `onError`, never left as an
 * unhandled rejection, and the next click asks for it again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { ConfigurationError, type DataTableError } from '@/core/errors';
import { __resetModalHostForTests } from '@/core/ModalHost';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { TableState } from '@/core/State';
import { defaultStrings } from '@/core/Strings';
import type { ColumnSchema } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import type { ExpressionEditorFactory } from '@/derived/ExpressionEditorTypes';
import { FilterPresetManager } from '@/filters/FilterPresets';
import { TableContainer } from '@/table/TableContainer';

class MockResizeObserver implements ResizeObserver {
  constructor(_: ResizeObserverCallback) {}
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const SCHEMA: ColumnSchema[] = [
  { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
  { name: 'dbl', type: 'integer', nullable: true, originalType: 'INTEGER', isDerived: true },
];

function makeBridge(): WorkerBridge {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('COUNT(')) return [{ count: 20 }];
    const limit = Number(/LIMIT (\d+)/.exec(sql)?.[1] ?? 0);
    return Array.from({ length: Math.min(limit, 20) }, (_, i) => ({
      __rowid__: i,
      id: i,
      dbl: i * 2,
    }));
  });
  return {
    query,
    initialize: vi.fn(),
    terminate: vi.fn(),
    clearQueryCache: vi.fn(),
    isInitialized: () => true,
  } as unknown as WorkerBridge;
}

/** A plain text box: CodeMirror measures text, and jsdom lays nothing out. */
const editorFactory: ExpressionEditorFactory = (container) => {
  const element = document.createElement('textarea');
  container.appendChild(element);
  return {
    element,
    getValue: () => element.value,
    setValue: (value) => void (element.value = value),
    focus: () => element.focus(),
    setError: () => {},
    updateCompletionContext: () => {},
    destroy: () => element.remove(),
  };
};

let table: TableContainer;
let state: TableState;
let actions: StateActions;
let onError: ReturnType<typeof vi.fn<(error: DataTableError) => void>>;
let rejections: unknown[];
const onRejection = (reason: unknown): void => void rejections.push(reason);

const root = (): HTMLElement => table.getElement();
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const announced = (): string => root().querySelector('.dt-announce')!.textContent ?? '';
const button = (selector: string): HTMLElement =>
  table.getElement().parentElement!.querySelector<HTMLElement>(selector)!;
const filterButton = (): HTMLElement =>
  button('.dt-col-header[data-column="id"] .dt-col-filter-btn');

interface LazyPanel {
  /** `details.panel` of the error a failed load reports. */
  name: string;
  module: string;
  opener: string;
  shown: () => boolean;
}

const styled = (selector: string) => (): boolean => {
  const el = document.querySelector<HTMLElement>(selector);
  return el !== null && el.style.display !== 'none';
};
const PANELS: LazyPanel[] = [
  {
    name: 'derivedEditPanel',
    module: '@/derived/DerivedColumnEditPanel',
    opener: '.dt-col-header[data-column="dbl"] .dt-derived-icon-btn',
    shown: styled('.dt-derived-edit-panel'),
  },
  {
    name: 'derivedModal',
    module: '@/derived/DerivedColumnModal',
    opener: '.dt-add-column-btn',
    shown: () => document.querySelector('.dt-derived-modal-backdrop--open') !== null,
  },
  {
    name: 'sqlFilterModal',
    module: '@/filters/SQLFilterModal',
    opener: '.dt-filter-expression-btn',
    shown: () => document.querySelector('.dt-sql-filter-modal-backdrop--open') !== null,
  },
  {
    name: 'presetPanel',
    module: '@/filters/FilterPresetPanel',
    opener: '.dt-filter-presets-btn',
    shown: styled('.dt-filter-preset-panel'),
  },
];
const panel = (name: string): LazyPanel => PANELS.find((p) => p.name === name)!;
const open = (): string[] => [
  ...PANELS.filter((p) => p.shown()).map((p) => p.name),
  ...(table.getFilterPanel()?.getIsOpen() ? ['filterPanel'] : []),
];

/** Hold a panel's chunk back, as a slow network does, until the returned call. */
function holdChunk({ module }: LazyPanel): () => Promise<void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  vi.doMock(module, async (importOriginal) => {
    await gate;
    return importOriginal();
  });
  return async () => {
    release();
    await import(/* @vite-ignore */ module);
    await sleep(30);
  };
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  rejections = [];
  process.on('unhandledRejection', onRejection);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const bridge = makeBridge();
  state = createTableState();
  actions = new StateActions(state, bridge);
  state.schema.set(SCHEMA);
  initializeColumnsFromSchema(state, SCHEMA);
  state.derivedColumns.set([{ kind: 'expression', name: 'dbl', expression: 'id * 2' }]);
  state.totalRows.set(20);
  state.filteredRows.set(20);
  state.tableName.set('t');
  onError = vi.fn();
  table = new TableContainer(container, state, actions, bridge, {
    onError,
    editorFactory,
    presetManager: new FilterPresetManager(),
  });
  await table.whenBodyReady();
});

afterEach(() => {
  table.destroy();
  __resetModalHostForTests();
  process.off('unhandledRejection', onRejection);
  for (const { module } of PANELS) vi.doUnmock(module);
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe.each(PANELS)('TableContainer — the $name while its chunk loads', (lazy) => {
  it('opens once the chunk is there', async () => {
    const release = holdChunk(lazy);
    button(lazy.opener).click();
    await sleep(10);
    expect(open()).toEqual([]);
    await release();
    expect(open()).toEqual([lazy.name]);
  });

  it('gives way to a panel opened meanwhile, which stays the only one open', async () => {
    const release = holdChunk(lazy);
    button(lazy.opener).click();
    filterButton().click();
    await sleep(30); // the filter panel's initial focus
    const focused = document.activeElement;
    expect(table.getFilterPanel()!.getElement().contains(focused)).toBe(true);
    await release();
    expect(open()).toEqual(['filterPanel']);
    expect(document.activeElement).toBe(focused);
  });

  it('opens after a second, impatient click', async () => {
    const release = holdChunk(lazy);
    button(lazy.opener).click();
    await sleep(10);
    button(lazy.opener).click();
    await release();
    expect(open()).toEqual([lazy.name]);
  });

  it('says that the chunk did not load, reports it, and asks again on the next click', async () => {
    vi.doMock(lazy.module, () => {
      throw new Error('chunk offline');
    });
    button(lazy.opener).click();
    await sleep(50);
    expect(rejections).toEqual([]);
    expect(onError).toHaveBeenCalledTimes(1);
    const error = onError.mock.calls[0]![0];
    expect(error).toBeInstanceOf(ConfigurationError);
    expect(error).toMatchObject({ code: 'CHUNK_LOAD_FAILED', details: { panel: lazy.name } });
    expect(error.cause).toBeInstanceOf(Error);
    expect(announced()).toBe(defaultStrings.values.panelLoadFailed);
    expect(open()).toEqual([]);

    vi.doUnmock(lazy.module);
    button(lazy.opener).click();
    await vi.waitFor(() => expect(open()).toEqual([lazy.name]), { timeout: 5000 });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('says nothing of a chunk that failed after the user went on', async () => {
    let fail!: (reason: Error) => void;
    const gate = new Promise<never>((_, reject) => (fail = reject));
    vi.doMock(lazy.module, () => gate);
    button(lazy.opener).click();
    filterButton().click();
    fail(new Error('chunk offline'));
    await sleep(50);
    expect(rejections).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
    expect(open()).toEqual(['filterPanel']);
  });

  it('opens nothing on a table destroyed meanwhile, and reports nothing', async () => {
    const release = holdChunk(lazy);
    button(lazy.opener).click();
    table.destroy();
    await release();
    expect(PANELS.filter((p) => p.shown())).toEqual([]);
    expect(rejections).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('TableContainer — what a lazy panel was asked for is gone', () => {
  it('does not edit a derived column hidden while the chunk loads', async () => {
    const lazy = panel('derivedEditPanel');
    const release = holdChunk(lazy);
    button(lazy.opener).click();
    actions.hideColumn('dbl');
    await sleep(30); // the header goes with the next frame
    await release();
    expect(open()).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('opens the SQL filter dialog on the chip asked for last', async () => {
    const first = actions.addRawSQLFilter('id > 1', 'one');
    const second = actions.addRawSQLFilter('id > 2', 'two');
    expect(first).not.toBe(second);
    const lazy = panel('sqlFilterModal');
    const release = holdChunk(lazy);
    const chips = () => [...root().querySelectorAll<HTMLElement>('.dt-filter-chip')];
    const label = (text: string) =>
      chips()
        .find((chip) => chip.textContent!.includes(text))!
        .querySelector<HTMLElement>('.dt-filter-chip-label')!;
    label('one').click();
    label('two').click();
    await release();
    expect(open()).toEqual(['sqlFilterModal']);
    const dialog = document.querySelector('.dt-sql-filter-modal-dialog')!;
    expect(dialog.querySelector('textarea')!.value).toBe('id > 2');
  });
});
