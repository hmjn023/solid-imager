import { call } from "@orpc/server";
import { activeRuns } from "@solid-imager/db";
import { eq } from "drizzle-orm";

import { expect, it } from "vitest";
import { jobsRouter } from "@solid-imager/backend/api/routers/jobs-router";
import { db } from "@solid-imager/backend/db";
import { jobBadgeCache } from "@solid-imager/backend/services/library-read-cache";

it("deletes only settled run trees and updates the failure badge", async () => {
	const [parent, failed, receipt] = await db
		.insert(activeRuns)
		.values([
			{ type: "batch_ccip_parent", status: "completed" },
			{ type: "auto_tagging", status: "failed" },
			{ type: "import_request", status: "completed" },
		])
		.returning();
	const [child] = await db
		.insert(activeRuns)
		.values({ type: "auto_tagging", parentId: parent.id, status: "pending" })
		.returning();
	for (const id of [child.id, parent.id, receipt.id]) {
		await expect(call(jobsRouter.delete, { id })).rejects.toMatchObject({
			code: id === parent.id ? "CONFLICT" : "BAD_REQUEST",
		});
	}
	jobBadgeCache.clear();
	const before = await call(jobsRouter.badge, undefined);
	await call(jobsRouter.delete, { id: failed.id });
	expect((await call(jobsRouter.badge, undefined)).failed).toBe(
		before.failed - 1,
	);
	await expect(call(jobsRouter.get, { id: failed.id })).rejects.toMatchObject({
		code: "NOT_FOUND",
	});

	await db
		.update(activeRuns)
		.set({ status: "completed" })
		.where(eq(activeRuns.id, child.id));
	await call(jobsRouter.delete, { id: parent.id });
	await expect(call(jobsRouter.get, { id: child.id })).rejects.toMatchObject({
		code: "NOT_FOUND",
	});
});
