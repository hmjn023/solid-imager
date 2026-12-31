import { auditRuns } from "~/infrastructure/jobs/run-audit";
import {
	activeRuns,
	authority,
	inspectRuntime,
	switchRuntime,
	switchImports,
} from "@solid-imager/db";
import { legacyJobs as jobs } from "@solid-imager/db/migrations";
import { oracleProperty, differs, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";
import { JobRepository } from "@solid-imager/backend/db/repositories";

async function prepareImports() {
	const state = await db.transaction((tx) => authority(tx, "imports"));
	await switchImports(db, "dedicated", state.epoch);
}
const law = "runtime-authority";
const clean = { missing: 0, extra: 0, changed: 0 };
oracleProperty({
	id: law,
	law: {
		statement:
			"Backfill, single-authority activation, retirement and rollback preserve parent membership, IDs, attempts and scheduled retries.",
		authority: "#621",
		limits: "Isolated PGlite, quiesced writers.",
	},
	owns: ["packages/backend/src/jobs/download-jobs.ts"],
	histories: {
		arbitrary: fc.array(
			fc.constantFrom("retry", "activate", "rollback", "retire"),
			{
				minLength: 1,
				maxLength: 7,
			},
		),
		runs: 4,
		fixedSeeds: [621],
		fixed: [
			{
				name: "both directions",
				history: [
					"retry",
					"activate",
					"retire",
					"retry",
					"rollback",
					"activate",
					"rollback",
				],
			},
		],
	},
	model: (actions) => {
		let retired = false,
			dedicated = false,
			retries = 0;
		return actions.map((action) => {
			if (action === "retry") retries++;
			else if (action === "retire") retired = dedicated;
			else if (action === "rollback") {
				retired = false;
				dedicated = false;
			} else dedicated = true;
			return { legacy: retired ? null : dedicated ? 0 : 3, retries };
		});
	},
	driver: async (actions, observe) => {
		await db.delete(activeRuns);
		const { state } = await db.transaction(inspectRuntime);
		let epoch = state.epoch;
		let dedicated = state.authority === "dedicated";
		let retired = false;
		if (dedicated) {
			await switchRuntime(db, "rollback", epoch++);
			dedicated = false;
		}
		await prepareImports();
		const root = crypto.randomUUID(),
			target = crypto.randomUUID(),
			id = crypto.randomUUID();
		await db.insert(activeRuns).values([
			{
				id: root,
				type: "import_batch_parent",
				payload: { total: 1 },
				status: "in_progress",
			},
			{
				id: target,
				type: "import_batch_target",
				parentId: root,
				status: "in_progress",
			},
			{
				id,
				parentId: target,
				type: "downloadImage",
				payload: { targetUrl: "https://example.org/" },
				availableAt: new Date("2030-01-01"),
			},
		]);
		await switchRuntime(db, "prepare", epoch++);
		for (const action of actions) {
			if (action === "retry")
				await db
					.update(activeRuns)
					.set({ retryCount: sql`retry_count+1` })
					.where(eq(activeRuns.id, id));
			else if (action === "retire") {
				if (!dedicated || retired)
					await expect(switchRuntime(db, action, epoch)).rejects.toThrow();
				else {
					await switchRuntime(db, action, epoch++);
					retired = true;
					await expect(db.select().from(jobs)).rejects.toThrow();
				}
			} else if ((action === "activate") !== dedicated) {
				retired = false;
				await switchRuntime(db, action, epoch++);
				dedicated = !dedicated;
			}
			const audit = await db.transaction(auditRuns);
			expect(audit.runtime.diff).toEqual(dedicated ? null : clean);
			expect(audit.runtime.storage.retired).toBe(retired);
			expect(audit.runtime.inventory.map((row) => row.destination)).toEqual([
				"download_runs",
				"batch_runs",
				"batch_items",
			]);
			expect(JSON.stringify(audit)).not.toContain("example.org");
			if (dedicated)
				expect(audit.archive).toContainEqual(
					expect.objectContaining({
						family: "runtime",
						type: "downloadImage",
						count: 1,
						destination: "download_runs",
					}),
				);
			const [run] = await db
				.select()
				.from(activeRuns)
				.where(eq(activeRuns.id, id));
			expect(run).toMatchObject({
				parentId: target,
				availableAt: new Date("2030-01-01"),
			});
			observe(action, {
				legacy: audit.runtime.storage.retired
					? null
					: (await db.select().from(jobs)).length,
				retries: run.retryCount,
			});
		}
	},
	check: (actions, trace, expected) =>
		differs(
			actions.join(","),
			law,
			trace.map((t) => t.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "lost run",
			law,
			history: { fixed: "both directions" },
			corrupt: (trace) => trace.slice(1),
		},
	],
});

it("fences old writers, rejects rollback during a claim and cascades across partitions", async () => {
	await db.delete(activeRuns);
	let { state } = await db.transaction(inspectRuntime);
	await prepareImports();
	if (!state.epoch) state = await switchRuntime(db, "prepare", 0);
	if (state.authority === "legacy")
		state = await switchRuntime(db, "activate", state.epoch);
	await expect(
		db.insert(jobs).values({ type: "downloadImage" }),
	).rejects.toThrow();
	const [parent] = await db
		.insert(activeRuns)
		.values({ type: "batch_ccip_parent", status: "in_progress" })
		.returning();
	const [target] = await db
		.insert(activeRuns)
		.values({
			parentId: parent.id,
			type: "import_batch_target",
			status: "in_progress",
		})
		.returning();
	await db.insert(activeRuns).values({
		parentId: target.id,
		type: "extract_ccip_vector",
		payload: {
			mediaId: crypto.randomUUID(),
			importBatchId: parent.id,
			importTargetId: target.id,
		},
	});
	expect(await JobRepository.claimPending(1)).toHaveLength(1);
	await expect(switchRuntime(db, "rollback", state.epoch)).rejects.toThrow(
		"Drain",
	);
	await db.delete(activeRuns).where(eq(activeRuns.id, parent.id));
	expect(await db.select().from(activeRuns)).toHaveLength(0);
});

it.each(["tagging", "ccip", "thumbnail"] as const)(
	"freezes %s membership and resumes only unfinished targets",
	async (kind) => {
		const { mediaSources, medias } = await import("@solid-imager/db/schema");
		const { queueFixedBatch } =
			await import("@solid-imager/backend/services/ai-batch-targets");
		await db.delete(activeRuns);
		await prepareImports();
		let { state } = await db.transaction(inspectRuntime);
		if (!state.epoch) state = await switchRuntime(db, "prepare", 0);
		if (state.authority === "legacy")
			await switchRuntime(db, "activate", state.epoch);
		const [{ id: mediaSourceId }] = await db
			.insert(mediaSources)
			.values({
				name: crypto.randomUUID(),
				type: "local",
				connectionInfo: { path: "/unused" },
			})
			.returning();
		const add = async () => {
			const id = crypto.randomUUID();
			await db.insert(medias).values({
				id,
				mediaSourceId,
				mediaType: "image",
				fileName: id,
				filePath: id,
				width: 32,
				height: 32,
				modifiedAt: new Date(),
			});
			return id;
		};
		const ids = [await add(), await add()];
		const input =
			kind === "thumbnail"
				? { kind, mediaSourceId, ids, size: 256 as const }
				: { kind, mediaSourceId };
		const batch = await queueFixedBatch(db, input);
		if (!batch) throw new Error("batch missing");
		expect(batch.total).toBe(2);
		if (kind === "thumbnail")
			expect((await queueFixedBatch(db, input))?.total).toBe(0);
		await add();
		const [one] = await JobRepository.claimPending(1);
		await JobRepository.finishAttempt(
			one.id,
			one.attemptCount ?? 1,
			{ status: "completed", result: null },
			one.claimToken,
		);
		await JobRepository.requestCancellation(batch.id);
		expect(await JobRepository.findById(batch.id)).toMatchObject({
			status: "cancelled",
			payload: { processed: 1, cancelled: 1, total: 2 },
		});
		await JobRepository.retryFailedBatch(batch.id);
		const work = await JobRepository.claimPending(10);
		expect(work).toHaveLength(1);
		expect(work[0].id).not.toBe(one.id);
		await JobRepository.finishAttempt(
			work[0].id,
			work[0].attemptCount ?? 1,
			{ status: "completed", result: null },
			work[0].claimToken,
		);
		expect(await JobRepository.findById(batch.id)).toMatchObject({
			status: "completed",
			payload: { processed: 2, cancelled: 0, total: 2 },
		});
		await db.delete(mediaSources).where(eq(mediaSources.id, mediaSourceId));
	},
);

it("routes every decoded type and parent to its declared partition", async () => {
	const { runDestinations, destinationFor } =
		await import("~/infrastructure/jobs/run-inventory");
	await db.delete(activeRuns);
	await prepareImports();
	let { state } = await db.transaction(inspectRuntime);
	if (!state.epoch) state = await switchRuntime(db, "prepare", 0);
	if (state.authority === "legacy")
		state = await switchRuntime(db, "activate", state.epoch);
	const types = Object.keys(runDestinations);
	await db
		.insert(activeRuns)
		.values(types.map((type) => ({ type, status: "completed" as const })));
	const rows = await db
		.select({
			type: sql<string>`type`,
			storage: sql<string>`tableoid::regclass::text`,
		})
		.from(sql`flow_runs`);
	expect(rows).toHaveLength(types.length);
	for (const row of rows) expect(row.storage).toBe(destinationFor(row.type));
	expect(destinationFor("sync_lancedb_delta")).toBe("unclassified");
	await expect(
		db.insert(activeRuns).values({ type: "sync_lancedb_delta" }),
	).rejects.toThrow();
	await db.delete(activeRuns);
	await switchRuntime(db, "rollback", state.epoch);
});

it("refuses promotion with incorrect parent counts without advancing the epoch", async () => {
	await db.delete(activeRuns);
	await prepareImports();
	let { state } = await db.transaction(inspectRuntime);
	if (state.authority === "dedicated")
		state = await switchRuntime(db, "rollback", state.epoch);
	if (!state.epoch) state = await switchRuntime(db, "prepare", 0);
	await db.insert(activeRuns).values({
		type: "import_batch_parent",
		status: "in_progress",
		payload: { total: 1 },
	});
	await expect(switchRuntime(db, "activate", state.epoch)).rejects.toThrow(
		"Reconcile batch",
	);
	expect((await db.transaction(inspectRuntime)).state).toEqual(state);
	await db.delete(activeRuns);
});

it("does not clear receipts excluded from the runtime shadow or retire a nonempty legacy table", async () => {
	await db.delete(activeRuns);
	await prepareImports();
	let { state } = await db.transaction(inspectRuntime);
	if (state.authority === "dedicated")
		state = await switchRuntime(db, "rollback", state.epoch);
	state = await switchRuntime(db, "prepare", state.epoch);
	// Simulate residue from an incomplete manual migration without disabling the fences outside this transaction.
	const inject = async () => {
		await db.transaction(async (tx) => {
			await tx.execute(sql`alter table public.jobs disable trigger user`);
			await tx.insert(jobs).values({ type: "import_request" });
			await tx.execute(sql`alter table public.jobs enable trigger user`);
		});
	};
	await inject();
	await expect(switchRuntime(db, "activate", state.epoch)).rejects.toThrow(
		"remaining legacy receipts",
	);
	expect(await db.select().from(jobs)).toHaveLength(1);
	await db.execute(sql`truncate table public.jobs`);
	const activated = await switchRuntime(db, "activate", state.epoch);
	await inject();
	await expect(switchRuntime(db, "retire", activated.epoch)).rejects.toThrow(
		"must be empty",
	);
	expect((await db.transaction(inspectRuntime)).state).toEqual(activated);
	expect(await db.select().from(jobs)).toHaveLength(1);
	await db.execute(sql`truncate table public.jobs`);
	await switchRuntime(db, "rollback", activated.epoch);
});
