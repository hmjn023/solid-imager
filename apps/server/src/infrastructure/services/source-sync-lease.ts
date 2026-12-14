import {
	claimSourceSync,
	renewSourceSync,
	finishSourceSync,
	recordSourceChange,
} from "@solid-imager/db";
import { db } from "~/infrastructure/db";
import { withJobExecutor } from "~/infrastructure/db/executor";
import { logger } from "~/infrastructure/logger";

export function markSourcePath(
	sourceId: string,
	path: string,
	operation: "upsert" | "delete",
) {
	return recordSourceChange(db, sourceId, path, operation);
}
export async function beginScan(sourceId: string) {
	const claim = await claimSourceSync(db, sourceId);
	if (!claim) return null;
	const renew = () => renewSourceSync(db, claim);
	const timer = setInterval(() => {
		void renew().catch((err) =>
			logger.warn({ err, sourceId }, "Directory sync heartbeat failed"),
		);
	}, 30000);
	return {
		stop: () => clearInterval(timer),
		renew,
		persist: (
			status: "idle" | "syncing" | "error",
			work: () => Promise<void>,
		) =>
			db.transaction(async (tx) => {
				if (status === "syncing") await renewSourceSync(tx, claim);
				else await finishSourceSync(tx, claim, status === "idle");
				await withJobExecutor(tx, work);
			}),
		guarded: (work: () => Promise<void>) =>
			db.transaction(async (tx) => {
				await renewSourceSync(tx, claim);
				await withJobExecutor(tx, work);
			}),
	};
}
export type Scan = NonNullable<Awaited<ReturnType<typeof beginScan>>>;
