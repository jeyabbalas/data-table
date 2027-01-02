/**
 * @vitest-environment jsdom
 *
 * The rules the table's seven panels and dialogs share, whichever of them it
 * is: one is open at a time, focus goes back to what opened it, a render
 * takes the panels in the table with it, a new schema closes the dialogs
 * over the page, and `destroy()` leaves none behind. How each waits for its
 * chunk is in `TableContainer.lazyPanels` and `TableContainer.inspectorOpen`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { __resetModalHostForTests, isAnyModalOpen } from '@/core/ModalHost';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { TableState } from '@/core/State';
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
  {
    name: 'point',
    type: 'nested',
    nullable: true,
    originalType: 'STRUCT(x DOUBLE, y DOUBLE)',
  },
  { name: 'dbl', type: 'integer', nullable: true, originalType: 'INTEGER', isDerived: true },
];

function makeBridge(): WorkerBridge {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('AS "json"')) return [{ json: '{"x":1.5,"y":2}', chars: 15 }];
    if (sql.includes('COUNT(')) return [{ count: 20 }];
    const limit = Number(/LIMIT (\d+)/.exec(sql)?.[1] ?? 0);
    return Array.from({ length: Math.min(limit, 20) }, (_, i) => ({
      __rowid__: i,
      id: i,
      point: "{'x': 1.5, 'y': 2.0}",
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

const $ = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector);
const grid = (): HTMLElement => table.getGridElement();
/** Focus and press a button, as a click or Enter on it does. */
const press = (selector: string) => (): void => {
  const button = $(selector)!;
  button.focus();
  button.click();
};

interface TablePanel {
  name: string;
  /** Inside the table, or a dialog over the page. */
  mounted: 'table' | 'page';
  element: string;
  ask: () => void;
  /** What focus goes back to. */
  opener: () => HTMLElement;
}

const header = (column: string): string => `.dt-col-header[data-column="${column}"]`;
const byButton = (
  name: string,
  mounted: TablePanel['mounted'],
  element: string,
  button: string,
): TablePanel => ({ name, mounted, element, ask: press(button), opener: () => $(button)! });

const PANELS: TablePanel[] = [
  byButton('filter panel', 'table', '.dt-filter-panel', `${header('id')} .dt-col-filter-btn`),
  byButton(
    'derived-column edit panel',
    'table',
    '.dt-derived-edit-panel',
    `${header('dbl')} .dt-derived-icon-btn`,
  ),
  byButton('add-column dialog', 'page', '.dt-derived-modal-backdrop', '.dt-add-column-btn'),
  byButton(
    'SQL filter dialog',
    'page',
    '.dt-sql-filter-modal-backdrop',
    '.dt-filter-expression-btn',
  ),
  byButton('preset panel', 'table', '.dt-filter-preset-panel', '.dt-filter-presets-btn'),
  {
    name: 'value inspector',
    mounted: 'table',
    element: '.dt-value-inspector',
    ask: () => void table.openValueInspector({ row: 1, column: 'point' }),
    // Not the cell, which can hold another row by then, nor where focus was.
    opener: grid,
  },
  byButton('extract panel', 'table', '.dt-extract-panel', `${header('point')} .dt-col-extract-btn`),
];
const IN_TABLE = PANELS.filter((panel) => panel.mounted === 'table');
const OVER_PAGE = PANELS.filter((panel) => panel.mounted === 'page');

const isShown = ({ mounted, element }: TablePanel): boolean => {
  const el = $(element);
  if (!el) return false;
  return mounted === 'page'
    ? el.classList.contains(`${element.slice(1)}--open`)
    : el.style.display !== 'none';
};
const shown = (): string[] => PANELS.filter(isShown).map((panel) => panel.name);

const soon = (check: () => void): Promise<void> => vi.waitFor(check, { interval: 2 });

async function open(panel: TablePanel): Promise<void> {
  panel.ask();
  await soon(() => expect(shown()).toEqual([panel.name]));
  // Its host takes focus, and hears presses outside it, a frame later.
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

/** Escape, pressed where focus is once the panel has it. */
async function escape(panel: TablePanel): Promise<void> {
  const el = $(panel.element)!;
  await soon(() => expect(el.contains(document.activeElement)).toBe(true));
  document.activeElement!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
}

/** A column change, which renders the table anew over the same data. */
const render = (): void => state.visibleColumns.set(['id', 'dbl', 'point']);

/** The cell the inspector is asked for, rendered with its value. */
const cellReady = (): Promise<void> =>
  soon(() =>
    expect($('[data-row-index="1"] [data-column="point"].dt-cell--inspectable')).not.toBeNull(),
  );

beforeEach(async () => {
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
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
  table = new TableContainer(container, state, actions, bridge, {
    editorFactory,
    presetManager: new FilterPresetManager(),
  });
  // jsdom lays nothing out: give the body a height, and let it render.
  Object.defineProperty($('.dt-body-scroll')!, 'clientHeight', { configurable: true, value: 320 });
  await table.whenBodyReady();
  table.getTableBody()!.getVirtualScroller().refresh();
  await cellReady();
});

afterEach(() => {
  table.destroy();
  __resetModalHostForTests();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('TableContainer: the rules its panels and dialogs share', () => {
  it('has one open at a time, whichever two are asked for in turn', async () => {
    for (const first of PANELS) {
      for (const second of PANELS) {
        if (second === first) continue;
        await open(first);
        await open(second);
        await escape(second);
        expect(shown()).toEqual([]);
      }
    }
  });

  it.each(PANELS)('gives focus back to what opened the $name', async (panel) => {
    await open(panel);
    await escape(panel);

    expect(shown()).toEqual([]);
    expect(document.activeElement).toBe(panel.opener());
  });

  it('gives focus to the Expression button after a SQL filter was edited from its chip', async () => {
    actions.addRawSQLFilter('id > 1', 'big');
    await soon(() => expect($('.dt-filter-chip-label--clickable')).not.toBeNull());
    const dialog = PANELS.find((panel) => panel.name === 'SQL filter dialog')!;
    await open({ ...dialog, ask: press('.dt-filter-chip-label--clickable') });
    expect($('.dt-sql-filter-modal-dialog--edit')).not.toBeNull();

    await escape(dialog);

    expect(document.activeElement).toBe($('.dt-filter-expression-btn'));
  });

  it.each(IN_TABLE)('destroys the $name with the render, and builds it anew', async (panel) => {
    await open(panel);
    const before = $(panel.element);

    render();

    expect(before!.isConnected).toBe(false);
    expect($(panel.element)).toBeNull();
    expect(isAnyModalOpen()).toBe(false);

    await cellReady();
    await open(panel);
    expect($(panel.element)).not.toBe(before);
  });

  it.each(OVER_PAGE)('leaves the $name open over a render', async (panel) => {
    await open(panel);
    const before = $(panel.element);

    render();

    expect(shown()).toEqual([panel.name]);
    expect($(panel.element)).toBe(before);
  });

  it.each(PANELS)('closes the $name for a new schema', async (panel) => {
    await open(panel);

    state.schema.set([...SCHEMA]);

    expect(shown()).toEqual([]);
    expect(isAnyModalOpen()).toBe(false);
    // A dialog is kept for the next time; a panel in the table is not.
    expect($(panel.element) !== null).toBe(panel.mounted === 'page');
  });

  it.each(PANELS)('leaves nothing of the $name behind once destroyed', async (panel) => {
    await open(panel);

    table.destroy();

    expect($(panel.element)).toBeNull();
    expect($('[role="dialog"]')).toBeNull();
    expect(isAnyModalOpen()).toBe(false);
  });
});
