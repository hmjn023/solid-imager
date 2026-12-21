import type { PublicationQueue } from "./run-ports";
import type { Transaction } from "../interfaces/transaction-manager";

// A queue lives for one publication transaction. Only buffer data on that
// queue, never across retries, savepoints that can be skipped, or workers.
export function batchedWrite<T>(
	save: (db: Transaction, records: T[]) => Promise<void>,
) {
	const batches = new WeakMap<PublicationQueue, T[]>();
	return async (db: Transaction, record: T, queue?: PublicationQueue) => {
		if (!queue?.beforeSettlement) return save(db, [record]);
		const pending = batches.get(queue);
		if (pending) {
			pending.push(record);
			return;
		}
		const records = [record];
		batches.set(queue, records);
		queue.beforeSettlement(async (tx) => save(tx, records));
	};
}
