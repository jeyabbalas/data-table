/**
 * @vitest-environment jsdom
 *
 * `PanelManager.followRow`: an in-place refresh of the annotated rows moves
 * the row the cursor is on, and what was asked for on its cell goes with it.
 * And `holdWhileOpen`: whose close it was. The other rules are tested where
 * they show, through the table:
 * `TableContainer.panels`, `.lazyPanels`, `.inspectorOpen`, `.valueInspector`
 * and `.extractColumn`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createTableState } from '@/core/State';
import { PanelManager } from '@/table/PanelManager';
import type { ValueInspector } from '@/table/ValueInspector';

const CELL = { row: 3, column: 'tags' };

let panels: PanelManager;
let held: string[];

beforeEach(() => {
  held = [];
  panels = new PanelManager({
    state: createTableState(),
    rootElement: document.createElement('div'),
    holdColumn: (column) => {
      held.push(column);
      return () => held.splice(held.indexOf(column), 1);
    },
    isFollowingRow: () => true,
    onLoadFailed: () => undefined,
  });
});

describe('an opening asked for on a cell whose row an in-place refresh moved', () => {
  it('F2 waiting for its row waits at the row’s new place, and is dropped with the row', () => {
    panels.pendingInspect = CELL;
    panels.followRow(CELL, 7);
    expect(panels.pendingInspect).toEqual({ row: 7, column: 'tags' });

    panels.followRow({ row: 7, column: 'tags' }, null);
    expect(panels.pendingInspect).toBeNull();
  });

  it('an inspector whose chunk is loading opens on the row’s new place', async () => {
    const request = panels.makeWayFor('valueInspector', { cell: CELL });
    const loading = panels.load(request, () => Promise.resolve('the chunk'));
    panels.followRow(CELL, 7);

    await expect(loading).resolves.toBe('the chunk');
    expect(request.cell).toEqual({ row: 7, column: 'tags' });
  });

  it('an inspector whose chunk is loading does not open once its row has left the view', async () => {
    const request = panels.makeWayFor('valueInspector', { cell: CELL });
    const loading = panels.load(request, () => Promise.resolve('the chunk'));
    panels.followRow(CELL, null);

    await expect(loading).resolves.toBeNull();
  });

  it('leaves alone what was asked for on another row, or in another column', async () => {
    for (const from of [
      { row: 4, column: 'tags' },
      { row: 3, column: 'name' },
    ]) {
      const request = panels.makeWayFor('valueInspector', { cell: CELL });
      const loading = panels.load(request, () => Promise.resolve('the chunk'));
      panels.pendingInspect = CELL;

      panels.followRow(from, null);

      expect(panels.pendingInspect).toBe(CELL);
      await expect(loading).resolves.toBe('the chunk');
      expect(request.cell).toBe(CELL);
    }
  });

  it('an open inspector says where its row is, and stays as it is without one', () => {
    const moveTo = vi.fn();
    panels.add('valueInspector', {
      getElement: () => document.createElement('div'),
      getShown: () => ({ ...CELL, rowId: 12 }),
      moveTo,
    } as unknown as ValueInspector);

    panels.followRow(CELL, null);
    panels.followRow({ row: 4, column: 'tags' }, 8);
    expect(moveTo).not.toHaveBeenCalled();

    panels.followRow(CELL, 7);
    expect(moveTo).toHaveBeenCalledExactlyOnceWith(7);
  });
});

describe('the column a panel is open for', () => {
  /** An inspector that is open on `tags`, and tells of its close as the real one does. */
  function openInspector(onUserClose: () => void): ValueInspector {
    const onOpenChange = panels.holdWhileOpen(onUserClose);
    const inspector = {
      getElement: () => document.createElement('div'),
      close: () => onOpenChange(null),
      destroy: () => onOpenChange(null),
    } as unknown as ValueInspector;
    panels.add('valueInspector', inspector);
    onOpenChange('tags');
    return inspector;
  }

  it('is held while the panel is open, and goes as it opens for another', () => {
    const onOpenChange = panels.holdWhileOpen();
    onOpenChange('tags');
    expect(held).toEqual(['tags']);
    onOpenChange('name');
    expect(held).toEqual(['name']);
    onOpenChange(null);
    expect(held).toEqual([]);
  });

  it('tells of a close by the user, and not of one by the table', () => {
    const onUserClose = vi.fn();
    openInspector(onUserClose).close();
    expect(onUserClose).toHaveBeenCalledOnce();

    openInspector(onUserClose);
    panels.makeWayFor('filterPanel'); // The user opens another panel
    expect(onUserClose).toHaveBeenCalledTimes(2);

    openInspector(onUserClose);
    panels.destroyInTable();
    expect(onUserClose).toHaveBeenCalledTimes(2);
    expect(held).toEqual([]);

    openInspector(onUserClose).close();
    expect(onUserClose).toHaveBeenCalledTimes(3);
  });
});
