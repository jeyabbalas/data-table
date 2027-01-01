/**
 * What a table's session is saved with besides the table's state: the
 * fingerprint of its data, and what a change of that data held back from it.
 *
 * Kept by `TableState`, as a signal, so that a save, which reads the state,
 * finds it, and `AutoSave` hears it change.
 */

import { createSignal, type Signal } from '../core/Signal';
import type { TableState } from '../core/State';
import type { DataFingerprint, HeldBackValues } from './types';

/** See {@link sessionDataOf}. */
export interface SessionData {
  /** The fingerprint of the data loaded, once it has been asked for. */
  readonly fingerprint?: DataFingerprint | undefined;
  /** What the session stored says was held back. */
  readonly heldBack?: HeldBackValues | undefined;
  /** Whether the session stored lacks some of this, for a save to add. */
  readonly unsaved?: boolean;
  /**
   * Whether the stored session stays as it is while this data is shown: it
   * holds values of other data, of which no copy could be made.
   */
  readonly keepStored?: boolean;
}

const sessionData = new WeakMap<TableState, Signal<SessionData>>();

/** The {@link SessionData} of the table whose state is `state`: empty until a load sets it. */
export function sessionDataOf(state: TableState): Signal<SessionData> {
  let data = sessionData.get(state);
  if (data === undefined) {
    data = createSignal<SessionData>({});
    sessionData.set(state, data);
  }
  return data;
}
