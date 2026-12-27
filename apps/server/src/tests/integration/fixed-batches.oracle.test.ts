import { canRetryJob } from "@solid-imager/core/jobs";
import {
	activeRuns,
	authority,
	inspectRuntime,
	switchImports,
	switchRuntime,
} from "@solid-imager/db";
import { mediaSources, medias } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";
import { JobRepository as repo } from "@solid-imager/backend/db/repositories";
import { queueEmbeddingBatch } from "@solid-imager/backend/jobs/embedding-jobs";
import { queueFixedBatch } from "@solid-imager/backend/services/ai-batch-targets";
import { listBatchTargets } from "@solid-imager/backend/services/job-batch-targets";

const source = crypto.randomUUID();
const ids = Array.from({ length: 3 }, () => crypto.randomUUID());
beforeAll(async () => {
	const imports = await db.transaction((tx) => authority(tx, "imports"));
	await switchImports(db, "dedicated", imports.epoch);
	const prepared = await switchRuntime(db, "prepare", 0);
	await switchRuntime(db, "activate", prepared.epoch);
	await db.insert(mediaSources).values({
		id: source,
		name: source,
		type: "local",
		connectionInfo: { path: "/unused" },
	});
	await db.insert(medias).values(
		ids.map((id) => ({
			id,
			mediaSourceId: source,
			mediaType: "image" as const,
			fileName: id,
			filePath: id,
			width: 16,
			height: 16,
		})),
	);
});
const kinds = ["embedding", "tagging", "ccip", "thumbnail"] as const;
async function start(kind: (typeof kinds)[number]) {
	await db.delete(activeRuns);
	const batch =
		kind === "embedding"
			? await queueEmbeddingBatch({ mediaSourceId: source, force: true })
			: await queueFixedBatch(
					db,
					kind === "thumbnail"
						? { kind, mediaSourceId: source, ids, size: 256 }
						: { kind, mediaSourceId: source, force: true },
				);
	if (!batch) throw new Error("Missing dedicated batch");
	return batch;
}
const law = "fixed-batch-resume";
oracleProperty({
	id: law,
	law: {
		statement:
			"Cancel and retry preserve the original items across a storage switch. Completed work stays terminal and repeated failure callbacks never advance progress twice.",
		authority: "#621",
		limits:
			"Isolated PGlite. No inference. Storage switches happen between claims.",
	},
	owns: [
		"packages/backend/src/services/ai-batch-targets.ts",
		"packages/backend/src/jobs/embedding-jobs.ts",
	],
	histories: {
		arbitrary: fc.record({
			kind: fc.constantFrom(...kinds),
			failed: fc.boolean(),
			rollback: fc.boolean(),
		}),
		runs: 5,
		fixedSeeds: [621],
		fixed: kinds.map((kind) => ({
			name: kind,
			history: { kind, failed: kind !== "embedding", rollback: true },
		})),
	},
	model: ({ failed }) => [
		{ processed: 1, failed: Number(failed), cancelled: failed ? 1 : 2 },
		{ processed: 3, failed: 0, cancelled: 0 },
	],
	driver: async ({ kind, failed, rollback }, observe) => {
		const { id, total } = await start(kind);
		expect(total).toBe(3);
		const [first] = await repo.claimPending(1);
		await repo.finishAttempt(
			first.id,
			first.attemptCount ?? 1,
			{ status: "completed", result: null },
			first.claimToken,
		);
		if (failed) {
			const [second] = await repo.claimPending(1);
			for (let i = 0; i < 2; i++)
				await repo.finishAttempt(
					second.id,
					second.attemptCount ?? 1,
					{ status: "failed", error: "fixture" },
					second.claimToken,
				);
		}
		await repo.requestCancellation(id);
		const check = async () => {
			const parent = await repo.findById(id);
			const page = await listBatchTargets({ id, offset: 0, limit: 10 });
			expect(page.items).toHaveLength(ids.length);
			expect(new Set(page.items.map((item) => item.mediaId))).toEqual(
				new Set(ids),
			);
			const count = (status: string) =>
				page.items.filter((item) => item.status === status).length;
			const counts = {
				processed: count("completed"),
				failed: count("failed"),
				cancelled: count("cancelled"),
			};
			expect(parent?.payload).toMatchObject({
				itemized: true,
				total: 3,
				...counts,
			});
			expect((await db.transaction(inspectRuntime)).inconsistentBatches).toBe(
				0,
			);
			observe("counts", counts);
		};
		await check();
		if (rollback) {
			const { state } = await db.transaction(inspectRuntime);
			const old = await switchRuntime(db, "rollback", state.epoch);
			await switchRuntime(db, "activate", old.epoch);
		}
		expect(await repo.retryFailedBatch(id)).not.toBeNull();
		expect(await repo.retryFailedBatch(id)).toBeNull();
		for (let i = 0; i < 2; i++) {
			const [next] = await repo.claimPending(1);
			expect(next.id).not.toBe(first.id);
			await repo.finishAttempt(
				next.id,
				next.attemptCount ?? 1,
				{ status: "completed", result: null },
				next.claimToken,
			);
		}
		await check();
	},
	check: (_history, trace, expected) =>
		differs(
			"counts",
			law,
			trace.map((t) => t.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "count a cancelled item twice",
			law,
			history: { fixed: "embedding" },
			corrupt: (trace) =>
				trace.map((t) => ({
					...t,
					value: { processed: 1, failed: 0, cancelled: 3 },
				})),
		},
	],
});

it("resumes previously cancelled embedding batches that predate the itemized marker", async () => {
	const { id } = await start("embedding");
	await repo.requestCancellation(id);
	await db
		.update(activeRuns)
		.set({ payload: sql`payload-'itemized'` })
		.where(eq(activeRuns.id, id));
	expect(
		canRetryJob({
			type: "batch_embedding_parent",
			status: "cancelled",
			progress: { failed: 0, cancelled: 3 },
		}),
	).toBe(true);
	expect(await repo.retryFailedBatch(id)).toMatchObject({
		status: "in_progress",
		payload: { cancelled: 0, total: 3 },
	});
	expect(
		(await listBatchTargets({ id, offset: 0, limit: 10 })).items.map(
			(t) => t.status,
		),
	).toEqual(["pending", "pending", "pending"]);
});
it("refuses a storage switch if an item has lost its work despite matching parent counts", async () => {
	await start("ccip");
	await db.delete(activeRuns).where(eq(activeRuns.type, "extract_ccip_vector"));
	const report = await db.transaction(inspectRuntime);
	expect(report.inconsistentBatches).toBe(1);
	await expect(
		switchRuntime(db, "rollback", report.state.epoch),
	).rejects.toThrow("Reconcile batch");
	expect((await db.transaction(inspectRuntime)).state).toEqual(report.state);
});

it("rejects a legacy array payload even when all work rows still exist", async () => {
	await start("tagging");
	await db
		.update(activeRuns)
		.set({
			payload: sql`jsonb_build_array('{"force":true}'::text, payload-'force')`,
		})
		.where(eq(activeRuns.type, "auto_tagging"));
	const report = await db.transaction(inspectRuntime);
	expect(report.inconsistentBatches).toBe(1);
	await expect(
		switchRuntime(db, "rollback", report.state.epoch),
	).rejects.toThrow("Reconcile batch");
});
