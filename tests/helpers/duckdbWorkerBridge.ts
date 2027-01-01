/**
 * A real `WorkerBridge`, with its query cache, its priorities and its
 * messages, whose worker is a mock that runs what it is sent on the Node
 * DuckDB of `harness`, one message at a time, in the order of the worker's
 * own queue (`src/worker/dispatcher.ts`): the `'high'` ones first, then the
 * `'elevated'` ones, each level in the order posted.
 *
 * `makeNodeBridge` stands in for the bridge instead: take this one where the
 * test is about the bridge itself.
 */
import { WorkerBridge, type WorkerBridgeOptions } from '@/data/WorkerBridge';
import { toErrorPayload } from '@/worker/dispatcher';
import type {
  CancelPayload,
  ExportPayload,
  LoadPayload,
  QueryPayload,
  WorkerMessage,
} from '@/worker/types';

import type { NodeDuckDBHarness } from './duckdbNode';
import { createMockWorker } from './mockWorker';
import { makeNodeBridge } from './nodeBridge';

export interface DuckDBWorkerBridge {
  bridge: WorkerBridge;
  /** The SQL the worker was sent, in the order posted, `LOAD` for a load; empty it at will. */
  sent: string[];
  /** The same in the order the worker ran it. */
  ran: string[];
  /** Resolves once the worker has run all it was sent, and what its answers made the page send. */
  idle(): Promise<void>;
}

/** The place of a message's priority in the worker's queue. */
function rank({ type, payload }: WorkerMessage): number {
  const priority = type === 'query' ? (payload as QueryPayload).priority : undefined;
  return priority === 'high' ? 0 : priority === 'elevated' ? 1 : 2;
}

const textOf = ({ type, payload }: WorkerMessage): string =>
  type === 'load' ? 'LOAD' : (payload as { sql: string }).sql;

/** See the top of this file. Call `bridge.terminate()` once done. */
export async function duckdbWorkerBridge(
  harness: NodeDuckDBHarness,
  options: Omit<WorkerBridgeOptions, 'workerFactory'> = {},
): Promise<DuckDBWorkerBridge> {
  const duckdb = makeNodeBridge(harness.conn, harness.db);
  const sent: string[] = [];
  const ran: string[] = [];
  const queue: WorkerMessage[] = [];
  let running = false;

  const answer = async (msg: WorkerMessage): Promise<unknown> => {
    if (msg.type === 'load') {
      const { data, ...rest } = msg.payload as LoadPayload;
      return duckdb.loadData(data, rest);
    }
    if (msg.type === 'export') {
      const { sql, format } = msg.payload as ExportPayload;
      return { buffer: (await duckdb.exportToBuffer(sql, format)).buffer };
    }
    return { rows: await duckdb.query((msg.payload as QueryPayload).sql) };
  };
  const pump = async (): Promise<void> => {
    if (running) return;
    running = true;
    // What is posted in one go is queued before the first of it runs.
    await Promise.resolve();
    for (let msg = queue.shift(); msg; msg = queue.shift()) {
      ran.push(textOf(msg));
      try {
        mock.sendFromWorker({ id: msg.id, type: 'result', payload: await answer(msg) });
      } catch (error) {
        const payload = toErrorPayload(error, 'Unknown error', 'QUERY_RUNTIME');
        mock.sendFromWorker({ id: msg.id, type: 'error', payload });
      }
    }
    running = false;
  };

  const mock = createMockWorker({
    onMessage: (msg) => {
      if (msg.type === 'cancel') {
        const { targetId } = msg.payload as CancelPayload;
        const at = queue.findIndex(({ id }) => id === targetId);
        if (at !== -1) queue.splice(at, 1);
      } else if (msg.type !== 'init') {
        sent.push(textOf(msg));
        const at = queue.findIndex((queued) => rank(queued) > rank(msg));
        queue.splice(at === -1 ? queue.length : at, 0, msg);
        void pump();
      }
      return undefined;
    },
  });
  const bridge = new WorkerBridge({ ...options, workerFactory: () => mock.worker });
  await bridge.initialize();
  const idle = async (): Promise<void> => {
    // An answer is taken up in promises, and some work waits for a frame.
    for (let quiet = 0; quiet < 3; quiet = running ? 0 : quiet + 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  return { bridge, sent, ran, idle };
}
