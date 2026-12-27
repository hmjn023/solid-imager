import { AsyncLocalStorage } from "node:async_hooks";
import type { DrizzleExecutor } from "@solid-imager/db";
import { db } from ".";

const RAW_DB = Symbol.for("solid-imager.rawDb");

// Nested repository calls during a claimed publication share the row lock and rollback.
// The HTTP handler and background worker may be built into separate SSR and
// Nitro modules. They must see the same claim scope when using the shared DB.
const slot = Symbol.for("solid-imager.jobExecutor");
const host: typeof process & { [slot]?: AsyncLocalStorage<DrizzleExecutor> } =
	process;
const jobExecutor = (host[slot] ??= new AsyncLocalStorage<DrizzleExecutor>());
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
