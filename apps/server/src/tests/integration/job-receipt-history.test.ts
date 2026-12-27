import { call } from "@orpc/server";
import { activeRuns, switchImports, switchRuntime } from "@solid-imager/db";
import { importRequests } from "@solid-imager/db/schema";
import { canCancelJobType } from "@solid-imager/core/jobs";
import { expect, it } from "vitest";
import { jobsRouter } from "@solid-imager/backend/api/routers/jobs-router";
import { db } from "@solid-imager/backend/db";
import { jobBadgeCache } from "@solid-imager/backend/services/library-read-cache";

it("merges receipt history before filtering, ordering and pagination across both cutovers", async () => {
	const payload = {
		targetUrl: "https://example.org/private.png",
		cookies: [{ name: "session", value: "secret" }],
	};
	const [pending, approved, batch, work] = await db
		.insert(activeRuns)
		.values([
			{ type: "import_request", payload },
			{ type: "import_request", payload, status: "completed" },
			{
				type: "import_request",
				payload,
				status: "completed",
				result: { batchId: crypto.randomUUID() },
			},
			{ type: "processMedia", payload: {} },
		])
		.returning();
	async function check() {
		const active = { status: "active" as const, limit: 1, offset: 0 };
		const first = await call(jobsRouter.list, active);
		expect(first.total).toBe(2);
		expect(first.items[0].id).toBe(work.id);
		expect(
			(await call(jobsRouter.list, { ...active, offset: 1 })).items[0].id,
		).toBe(pending.id);
		const receipts = await call(jobsRouter.list, {
			type: "import_request",
			limit: 10,
			offset: 0,
		});
		expect(receipts.total).toBe(2);
		expect(receipts.items.map((job) => job.id)).toEqual([
			pending.id,
			approved.id,
		]);
		expect(JSON.stringify(receipts)).not.toContain("secret");
		expect(await call(jobsRouter.types, undefined)).toEqual([
			"import_request",
			"processMedia",
		]);
		jobBadgeCache.clear();
		expect(await call(jobsRouter.badge, undefined)).toMatchObject({
			active: 2,
		});
		for (const row of [pending, approved, batch]) {
			const dto = await call(jobsRouter.get, { id: row.id });
			expect(dto).toMatchObject({
				id: row.id,
				status: row.status,
				type: "import_request",
			});
			expect(JSON.stringify(dto)).not.toContain("secret");
		}
	}
	await check();
	await switchImports(db, "dedicated", 0);
	await check();
	await switchRuntime(db, "prepare", 0);
	await switchRuntime(db, "activate", 1);
	await check();
	const [alias] = await db
		.insert(importRequests)
		.values({ status: "alias", canonicalId: pending.id, input: payload })
		.returning();
	await check();
	expect(await call(jobsRouter.get, { id: alias.id })).toMatchObject({
		id: alias.id,
		status: "pending",
	});
	expect(canCancelJobType("import_request")).toBe(true);
	await expect(
		call(jobsRouter.cancel, { id: approved.id }),
	).rejects.toMatchObject({ code: "BAD_REQUEST" });
	const cancelled = await call(jobsRouter.cancel, { id: pending.id });
	expect(cancelled).toMatchObject({
		id: pending.id,
		status: "cancelled",
		cancelledAt: expect.any(Date),
	});
	expect(JSON.stringify(cancelled)).not.toContain("secret");
	expect(await call(jobsRouter.badge, undefined)).toMatchObject({ active: 1 });
	for (const id of [alias.id, pending.id])
		await expect(call(jobsRouter.get, { id })).rejects.toMatchObject({
			code: "NOT_FOUND",
		});
});
