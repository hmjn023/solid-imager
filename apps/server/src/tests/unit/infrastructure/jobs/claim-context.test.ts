import { expect, it, vi } from "vitest";
import type { DrizzleExecutor } from "@solid-imager/db";
import { withJobExecutor } from "@solid-imager/backend/db/executor";

it("shares the current transaction across separate server bundles but not concurrent jobs", async () => {
	vi.resetModules();
	const { getExecutor } = await import("@solid-imager/backend/db/executor");
	const transactions = [{ id: 1 }, { id: 2 }] as unknown as DrizzleExecutor[];
	await Promise.all(
		transactions.map((tx) =>
			withJobExecutor(tx, async () => {
				await Promise.resolve();
				expect(getExecutor()).toBe(tx);
			}),
		),
	);
	expect(transactions).not.toContain(getExecutor());
});
