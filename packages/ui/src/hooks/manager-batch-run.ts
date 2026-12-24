import "@solid-imager/core/ark-config";
import { uuidSchema } from "@solid-imager/core/primitives";
import { similarityModelSchema } from "@solid-imager/core/search";
import { type } from "arktype";
import {
	readUiStorageValue,
	removeUiStorageValue,
	UI_STORAGE_KEYS,
} from "../shared/ui-storage";

const managerBatchRunSchema = type({
	jobId: uuidSchema,
	tab: "'tagging' | 'vectors' | 'thumbnails'",
	vectorModel: similarityModelSchema,
	"mediaSourceId?": uuidSchema,
	force: "boolean",
});

export type ManagerBatchRun = typeof managerBatchRunSchema.infer;

/**
 * Reads the resumable batch from storage; malformed or outdated data is removed.
 *
 * @param storage - Session storage containing the saved batch.
 * @returns The validated batch, or null if missing or invalid.
 */
export function readManagerBatchRun(storage: Storage): ManagerBatchRun | null {
	const raw = readUiStorageValue(storage, UI_STORAGE_KEYS.managerBatchRun);
	if (!raw) return null;
	try {
		const result = managerBatchRunSchema(JSON.parse(raw));
		if (!(result instanceof type.errors)) return result;
	} catch {
		// Invalid optional UI state must not break Manager.
	}
	removeUiStorageValue(storage, UI_STORAGE_KEYS.managerBatchRun);
	return null;
}

/** Persists the current batch for session recovery; unavailable storage is ignored. */
export function saveManagerBatchRun(
	storage: Storage,
	run: ManagerBatchRun,
): void {
	try {
		storage.setItem(UI_STORAGE_KEYS.managerBatchRun, JSON.stringify(run));
	} catch {
		// A blocked session store must not prevent submitting jobs.
	}
}

/** Returns session storage when available, including in privacy-restricted browsers. */
export function managerSessionStorage(): Storage | undefined {
	try {
		return typeof window === "undefined" ? undefined : window.sessionStorage;
	} catch {
		return undefined;
	}
}

export function forgetManagerBatchRun(storage: Storage): void {
	removeUiStorageValue(storage, UI_STORAGE_KEYS.managerBatchRun);
}
