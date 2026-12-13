import { AsyncLocalStorage } from "node:async_hooks";
import type { DrizzleExecutor } from "@solid-imager/db";
import { db } from "~/infrastructure/db/index";

// Nested repository calls during a claimed publication share the row lock and rollback.
const jobExecutor = new AsyncLocalStorage<DrizzleExecutor>();
export function withJobExecutor<T>(
	tx: DrizzleExecutor,
	work: () => Promise<T>,
) {
	return jobExecutor.run(tx, work);
}

function isTransactionClient(value: unknown): value is DrizzleExecutor {
	return (
		value !== null &&
		typeof value === "object" &&
		"select" in value &&
		"insert" in value
	);
}

export function getExecutor(tx?: unknown): DrizzleExecutor {
	return isTransactionClient(tx) ? tx : (jobExecutor.getStore() ?? db);
}
