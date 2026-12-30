/**
 * A session record over the size a browser takes in one value (133,169,152
 * bytes in Chromium), as one with a vector column of ten million values is.
 * The write fails each time, after the record was serialized for nothing,
 * and with an error that is no `QuotaExceededError`, so every later change
 * tried again and reported it again. It is reported once, and tried again
 * once the record can have become smaller.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PersistenceError } from '@/core/errors';
import type { TableState } from '@/core/State';
import { UndoManager, captureSnapshot } from '@/core/UndoManager';
import { AutoSave } from '@/persistence/AutoSave';
import type { SessionStore } from '@/persistence/SessionStore';

import { makeState } from '../helpers/sessionDatabases';

// As Chromium 159 words it, and Firefox.
const MESSAGES = [
  'The serialized keys and/or value are too large (size=206830707 bytes, max=133169152 bytes).',
  'The serialized value is too large (size=1200000000 bytes, max=1072693248 bytes).',
];

function tooLarge(message = MESSAGES[0]!): Error {
  return Object.assign(new Error(message), { name: 'UnknownError' });
}

function makeStore() {
  return {
    save: vi.fn().mockRejectedValue(tooLarge()),
    saveSync: vi.fn(),
  };
}

let state: TableState;
let undoManager: UndoManager;
let store: ReturnType<typeof makeStore>;
let onError: ReturnType<typeof vi.fn<(error: PersistenceError) => void>>;
let autoSave: AutoSave;

beforeEach(() => {
  vi.useFakeTimers();
  state = makeState();
  undoManager = new UndoManager();
  store = makeStore();
  onError = vi.fn();
  autoSave = new AutoSave(state, store as unknown as SessionStore, { undoManager, onError });
  autoSave.enable();
});

afterEach(() => {
  autoSave.destroy();
  vi.useRealTimers();
});

const vector = (name: string) =>
  ({ kind: 'vector', name, vectorType: 'float', values: [1, 2] }) as const;

let width = 100;
/** A change as an action makes it, with its undo step, and the save it asks for. */
async function change(): Promise<void> {
  undoManager.push(captureSnapshot(state));
  state.columnWidths.set(new Map([['id', ++width]]));
  await vi.advanceTimersByTimeAsync(1000);
}

describe('a session record too large for the browser', () => {
  it.each(MESSAGES)('is reported once as SAVE_FAILED: %s', async (message) => {
    store.save.mockRejectedValue(tooLarge(message));
    await change();
    await change();
    await change();
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(PersistenceError);
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'SAVE_FAILED', message });
  });

  it('is not tried as the page is left either', async () => {
    await change();
    state.columnWidths.set(new Map([['id', ++width]]));
    autoSave.flushPendingSave();
    expect(store.saveSync).not.toHaveBeenCalled();
  });

  it('is tried again once the derived columns have changed', async () => {
    state.derivedColumns.set([vector('a'), vector('b')]);
    await vi.advanceTimersByTimeAsync(1000);
    await change();
    expect(store.save).toHaveBeenCalledTimes(1);

    // Still too large: reported again, once.
    state.derivedColumns.set([vector('a')]);
    await vi.advanceTimersByTimeAsync(1000);
    await change();
    expect(store.save).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(2);

    store.save.mockResolvedValue(undefined);
    state.derivedColumns.set([]);
    await vi.advanceTimersByTimeAsync(1000);
    await change();
    expect(store.save).toHaveBeenCalledTimes(4);
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('is tried again once the undo steps were cleared, not once they were undone', async () => {
    await change();
    const step = undoManager.undo(captureSnapshot(state));
    expect(step).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(undoManager.canUndo).toBe(false);
    expect(store.save).toHaveBeenCalledTimes(1);

    undoManager.clear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.save).toHaveBeenCalledTimes(2);
  });

  it('is tried again when the derived columns change while the write runs', async () => {
    state.derivedColumns.set([vector('a')]);
    let fail!: () => void;
    store.save.mockImplementationOnce(
      () => new Promise((_resolve, reject) => (fail = () => reject(tooLarge()))),
    );
    await vi.advanceTimersByTimeAsync(1000);
    store.save.mockResolvedValue(undefined);
    state.derivedColumns.set([]);
    fail();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(store.save).toHaveBeenCalledTimes(2);
  });

  it('is tried again once auto-save is enabled again', async () => {
    await change();
    autoSave.disable();
    autoSave.enable();
    await change();
    expect(store.save).toHaveBeenCalledTimes(2);
  });

  it('does not stop the saves for annotations alone that were too large', async () => {
    store.save.mockRejectedValue(
      new PersistenceError(`The annotations of "t" were not saved (${MESSAGES[0]})`, {
        code: 'SAVE_FAILED',
        details: { record: 'annotations', tableName: 't' },
      }),
    );
    await change();
    await change();
    expect(store.save).toHaveBeenCalledTimes(2);
  });
});
