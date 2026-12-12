import { expect } from "@playwright/test";
import { createClient } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { E2E_SOURCE_ID } from "./fixture";

export async function waitForSourceSync(
	url: string,
	sourceId = E2E_SOURCE_ID,
): Promise<void> {
	const client = createClient(appContract, { url });
	// The first API request starts maintenance. Its initial scan emits source events
	// that can otherwise invalidate queries while the first scenario mounts.
	await expect
		.poll(
			async () => {
				const sources = await client.sources.list();
				const source = sources.find(({ id }) => id === sourceId);
				if (!source) throw new Error(`Missing E2E source ${sourceId}`);
				if (source.syncStatus === "error") {
					throw new Error(
						`Initial E2E source sync failed: ${source.lastSyncError}`,
					);
				}
				return source.lastSyncCompletedAt;
			},
			{ timeout: 30_000, message: "Waiting for initial E2E source sync" },
		)
		.toBeTruthy();
}
