import { call } from "@orpc/server";
import {
	auditImportRequests,
	authority,
	switchImports,
} from "@solid-imager/db";
import { legacyJobs as jobs } from "@solid-imager/db/migrations";
import { importRequests, mediaSources } from "@solid-imager/db/schema";
import { oracleProperty, differs, pass } from "@tanstack/oracles";
import { eq } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, afterAll, expect, it } from "vitest";
import { importsRouter } from "@solid-imager/backend/api/routers/imports-router";
import { db } from "@solid-imager/backend/db";
import { withJobExecutor } from "@solid-imager/backend/db/executor";
import {
	processImportRequests,
	cancelImportRequests,
} from "@solid-imager/backend/services/import-queue-service";

const source = crypto.randomUUID();
const law = "import-receipt-shadow";
const targetUrl = "https://example.org/a.png";
const clean = { missing: 0, extra: 0, changed: 0 };
beforeAll(async () => {
	await db.insert(mediaSources).values({
		id: source,
		name: "import",
		type: "local",
		connectionInfo: { path: "/unused" },
	});
});
afterAll(async () => {
	await db.delete(jobs);
	await db.delete(mediaSources).where(eq(mediaSources.id, source));
});
oracleProperty({
	id: law,
	law: {
		statement:
			"Only jobs authorizes approval. Every committed receipt is mirrored by ID, including its private input, without exposing credentials to review clients.",
		authority: "#621 and importsContract.listPending/countPending",
		limits: "Isolated PGlite, without starting the download worker.",
	},
	owns: [
		"packages/backend/src/api/routers/imports-router.ts",
		"packages/backend/src/services/import-queue-service.ts",
	],
	histories: {
		arbitrary: fc.array(fc.constantFrom("approve", "cancel", "rollback"), {
			minLength: 1,
			maxLength: 6,
		}),
		runs: 6,
		fixedSeeds: [621],
		fixed: [
			{ name: "approve once", history: ["approve", "approve", "cancel"] },
			{ name: "cancel first", history: ["cancel", "approve"] },
			{ name: "rollback", history: ["rollback", "approve"] },
		],
	},
	model: (actions) => {
		let status = "pending";
		const review = () =>
			status === "pending"
				? { items: [{ sameId: true, item: { targetUrl } }], count: 1 }
				: { items: [], count: 0 };
		return actions.map((action) => {
			const before = review();
			if (status === "pending" && action !== "rollback")
				status = action === "approve" ? "completed" : "removed";
			return {
				before,
				after: review(),
				status,
				downloads: status === "completed" ? 1 : 0,
				diff: clean,
			};
		});
	},
	driver: async (actions, observe) => {
		await db.delete(jobs);
		const payload = {
			targetUrl,
			cookies: [{ name: "session", value: "private" }],
			userAgent: "internal",
			filePath: "/private/file",
		};
		const [request] = await db
			.insert(jobs)
			.values({ type: "import_request", payload })
			.returning();
		// Observe the public projection alongside the private receipt, including failed reads.
		const review = async () => {
			const [list, total] = await Promise.allSettled([
				call(importsRouter.listPending, undefined),
				call(importsRouter.countPending, undefined),
			]);
			return {
				items:
					list.status === "fulfilled"
						? list.value.map(({ id, item }) => ({
								sameId: id === request.id,
								item,
							}))
						: "list failed",
				count:
					total.status === "fulfilled" ? total.value.count : "count failed",
			};
		};
		const [shadow] = await db.select().from(importRequests);
		expect(shadow).toMatchObject({
			id: request.id,
			input: payload,
			status: "pending",
		});
		for (const action of actions) {
			const before = await review();
			if (action === "approve")
				await processImportRequests([request.id], source);
			else if (action === "cancel") await cancelImportRequests([request.id]);
			else
				await expect(
					db.transaction(async (tx) => {
						await tx.delete(jobs).where(eq(jobs.id, request.id));
						expect(await tx.select().from(importRequests)).toEqual([]);
						throw new Error("rollback");
					}),
				).rejects.toThrow("rollback");
			const [row] = await db
				.select()
				.from(importRequests)
				.where(eq(importRequests.id, request.id));
			const downloads = await db
				.select({ id: jobs.id })
				.from(jobs)
				.where(eq(jobs.type, "downloadImage"));
			observe(action, {
				before,
				after: await review(),
				status: row?.status ?? "removed",
				downloads: downloads.length,
				diff: await auditImportRequests(db),
			});
		}
	},
	check: (actions, trace, expected) =>
		differs(
			actions.join(","),
			law,
			trace.map((item) => item.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "missing shadow",
			law,
			history: { fixed: "approve once" },
			corrupt: (trace) =>
				trace.map((item) => ({ ...item, value: { status: "removed" } })),
		},
	],
});

it("counts missing, extra and changed receipts without returning inputs", async () => {
	await db.delete(jobs);
	const [first, second] = await db
		.insert(jobs)
		.values([{ type: "import_request" }, { type: "import_request" }])
		.returning();
	await db
		.update(importRequests)
		.set({ input: { cookies: ["secret"] } })
		.where(eq(importRequests.id, first.id));
	await db.delete(importRequests).where(eq(importRequests.id, second.id));
	await db.insert(importRequests).values({ status: "pending" });
	expect(await auditImportRequests(db)).toEqual({
		missing: 1,
		extra: 1,
		changed: 1,
	});
	await db.delete(importRequests);
});

it("cuts over without duplicate approvals, fences legacy writes and rolls back with original IDs", async () => {
	const { switchRuntime, activeRuns } = await import("@solid-imager/db");
	await db.delete(jobs);
	const original = { targetUrl, cookies: [{ name: "secret" }] };
	const [first, second, invalid] = await db
		.insert(jobs)
		.values(
			[original, JSON.stringify(original), null].map((payload) => ({
				type: "import_request",
				payload,
			})),
		)
		.returning();
	const [interrupted] = await db
		.insert(jobs)
		.values({
			type: "import_request",
			payload: original,
			status: "in_progress",
			attemptCount: 1,
			claimToken: crypto.randomUUID(),
			leaseExpiresAt: new Date(Date.now() + 60_000),
		})
		.returning();
	const before = await db.select().from(importRequests);
	await expect(
		db.transaction(async (tx) => {
			await switchImports(tx, "dedicated", 0);
			throw new Error("interrupted");
		}),
	).rejects.toThrow("interrupted");
	expect(await auditImportRequests(db)).toEqual(clean);
	expect(await switchImports(db, "dedicated", 0)).toMatchObject({ epoch: 1 });
	expect(await db.select().from(jobs)).toHaveLength(0);
	await expect(
		db.insert(jobs).values({ type: "import_request", payload: original }),
	).rejects.toThrow();
	expect(
		(await db.select().from(importRequests)).find((r) => r.id === invalid.id)
			?.status,
	).toBe("blocked");
	await switchRuntime(db, "prepare", 0);
	await switchRuntime(db, "activate", 1);
	await switchRuntime(db, "retire", 2);
	await expect(switchImports(db, "legacy", 1)).rejects.toThrow(
		"Roll back runtime first",
	);
	const pending = await call(importsRouter.listPending, undefined);
	expect(pending).toHaveLength(1);
	expect(pending[0].item).toEqual({ targetUrl });
	const alias = pending[0].id === first.id ? second : first;
	const accepted = await processImportRequests([alias.id], source);
	expect(accepted.processedCount).toBe(1);
	expect(
		(await processImportRequests([first.id, second.id], source)).processedCount,
	).toBe(0);
	const item = { targetUrl: "https://example.org/other.png" };
	const result = await call(importsRouter.bulkAdd, { items: [item, item] });
	expect(result.addedCount).toBe(1);
	expect((await call(importsRouter.countPending, undefined)).count).toBe(1);
	const downloads = await db.select().from(activeRuns);
	expect(downloads).toMatchObject([{ type: "downloadImage" }]);
	await switchRuntime(db, "rollback", 3);
	expect(await db.select().from(jobs)).toEqual(downloads);
	await expect(switchImports(db, "legacy", 0)).rejects.toThrow("Stale");
	expect(await switchImports(db, "legacy", 1)).toMatchObject({ epoch: 2 });
	expect(await auditImportRequests(db)).toEqual(clean);
	const restored = await db
		.select()
		.from(jobs)
		.where(eq(jobs.type, "import_request"));
	for (const old of before)
		expect(restored.find((r) => r.id === old.id)?.payload).toEqual(old.input);
	expect(restored.find((row) => row.id === interrupted.id)).toMatchObject({
		status: "failed",
		attemptCount: 1,
		claimToken: null,
		leaseExpiresAt: null,
	});
	expect(restored.filter((row) => row.status === "completed")).toHaveLength(2);
	expect(restored.filter((row) => row.status === "pending")).toHaveLength(1);
});

const rollbackLaw = "approved-import-destination-rollback";
oracleProperty({
	id: rollbackLaw,
	law: {
		statement:
			"Rollback preserves approved receipts and aliases, linking only destinations that still exist.",
		authority: "#621",
		limits: "Isolated PGlite, stopped workers and legacy runtime.",
	},
	owns: ["packages/backend/src/services/import-queue-service.ts"],
	histories: {
		arbitrary: fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
		runs: 3,
		fixedSeeds: [621],
		fixed: [{ name: "deleted and retained", history: [true, false] }],
	},
	model: (deletions) =>
		deletions.map((deleted) => ({
			receipts: 2,
			completed: 2,
			linked: deleted ? 0 : 2,
			submitted: 2,
		})),
	driver: async (deletions, observe) => {
		// Leave the epoch and archive untouched for the next generated history.
		const reset = new Error("reset history");
		await expect(
			db.transaction(async (tx) => {
				await tx.delete(jobs);
				const { epoch } = await authority(tx, "imports");
				const groups = [];
				for (const [i, deleted] of deletions.entries()) {
					const destination = crypto.randomUUID();
					await tx.insert(mediaSources).values({
						id: destination,
						name: destination,
						type: "local",
						connectionInfo: { path: "/unused" },
					});
					const item = {
						type: "import_request",
						payload: { targetUrl: targetUrl + "?item=" + i },
					};
					const ids = await tx
						.insert(jobs)
						.values([item, item])
						.returning({ id: jobs.id });
					groups.push({ deleted, destination, ids: ids.map((row) => row.id) });
				}
				await switchImports(tx, "dedicated", epoch);
				for (const { deleted, destination, ids } of groups) {
					expect(
						(
							await withJobExecutor(tx, () =>
								processImportRequests(ids, destination),
							)
						).processedCount,
					).toBe(1);
					if (deleted)
						await tx
							.delete(mediaSources)
							.where(eq(mediaSources.id, destination));
				}
				await switchImports(tx, "legacy", epoch + 1);
				expect(await auditImportRequests(tx)).toEqual(clean);
				const restored = await tx
					.select()
					.from(jobs)
					.where(eq(jobs.type, "import_request"));
				for (const { deleted, destination, ids } of groups) {
					const rows = restored.filter((row) => ids.includes(row.id));
					observe(deleted ? "delete" : "retain", {
						receipts: rows.length,
						completed: rows.filter((row) => row.status === "completed").length,
						linked: rows.filter((row) => row.mediaSourceId === destination)
							.length,
						submitted: rows.filter(
							(row) =>
								row.result &&
								typeof row.result === "object" &&
								"targetSourceId" in row.result &&
								row.result.targetSourceId === destination,
						).length,
					});
				}
				throw reset;
			}),
		).rejects.toBe(reset);
	},
	check: (actions, trace, expected) =>
		differs(
			actions.join(","),
			rollbackLaw,
			trace.map((item) => item.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "orphaned receipts dropped",
			law: rollbackLaw,
			history: { fixed: "deleted and retained" },
			corrupt: (trace) => trace.slice(1),
		},
	],
});
