/**
 * When the rows a table's state names may have changed, for an export to
 * tell: it reads them in several queries, each of which finds the table by
 * its name, and would put the rows of two tables in one file.
 *
 * Kept beside the state, and not in it: `TableState` is public, and an app
 * that builds one of its own would lack a new member.
 */

import type { TableState } from './State';

interface DataChanges {
  /** Goes up as a change starts, and again as it ends. */
  count: number;
  /** The changes under way. */
  running: number;
}

const dataChanges = new WeakMap<TableState, DataChanges>();

function changesOf(state: TableState): DataChanges {
  let changes = dataChanges.get(state);
  if (changes === undefined) {
    changes = { count: 0, running: 0 };
    dataChanges.set(state, changes);
  }
  return changes;
}

/** Note that the table `state` names is about to be replaced or dropped. */
export function noteDataChange(state: TableState): void {
  changesOf(state).count++;
}

/**
 * Note a change of the table `state` names that takes a while, such as a
 * derived column replaced. Call the function it returns once it has ended,
 * whether it was made or not.
 */
export function startDataChange(state: TableState): () => void {
  const changes = changesOf(state);
  changes.count++;
  changes.running++;
  return () => {
    changes.count++;
    changes.running--;
  };
}

/**
 * Returns a function that says whether the table `state` names may have
 * changed since this call. Always so when a change was under way then: two
 * reads after this call may be one from before it and one from after.
 */
export function watchDataChanges(state: TableState): () => boolean {
  const changes = changesOf(state);
  const { count, running } = changes;
  return () => running > 0 || changes.count !== count;
}
