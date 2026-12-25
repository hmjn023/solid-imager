import { AsyncLocalStorage } from "node:async_hooks";
import type { DrizzleExecutor } from "@solid-imager/db";
import { db } from "~/infrastructure/db/index";

const RAW_DB = Symbol.for("solid-imager.rawDb");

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

function resolveDefaultDb(): DrizzleExecutor {
	const carrier: DrizzleExecutor & { readonly [RAW_DB]?: unknown } = db;
	const raw = carrier[RAW_DB];
	return isTransactionClient(raw) ? raw : db;
}

export function getExecutor(tx?: unknown): DrizzleExecutor {
	return isTransactionClient(tx)
		? tx
		: (jobExecutor.getStore() ?? resolveDefaultDb());
}
