import { migrateSavedBatches } from "@solid-imager/backend/services/ai-batch-targets";
import { retireTestJobs } from "@solid-imager/db/testing";
import { prepareVectorAttempt } from "@solid-imager/backend/jobs/vector-attempt";
import type { JobOutput } from "@solid-imager/core/jobs";
import { JobOutputError, requireJobTransaction } from "@solid-imager/db";
import { eq } from "drizzle-orm";
import { PostgresCcipVectorStore } from "@solid-imager/backend/ai/postgres-ccip-vector-store";
import { PostgresEmbeddingStore } from "@solid-imager/backend/ai/postgres-embedding-store";
import {
	CCIP_MODEL,
	CCIP_EMBEDDING_VERSION,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	EMBEDDING_GEMMA_DIMENSIONS,
} from "@solid-imager/core/search";
import {
	CCIP_VECTOR_DIMENSIONS,
	ccipEmbeddings,
	imageEmbeddings,
} from "@solid-imager/db/schema";
import { call } from "@orpc/server";
import { createFixedMediaBatch, createRepositories } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { medias, mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { beforeAll, expect, it } from "vitest";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";
import { jobsRouter } from "@solid-imager/backend/api/routers/jobs-router";
import { db } from "@solid-imager/backend/db";
import { services } from "@solid-imager/backend/service-registry";

const repositories = createRepositories(() => db, console);
const repo = repositories.job;
const mediaSourceId = "10000000-0000-4000-8000-000000000001";
const mediaId = "20000000-0000-4000-8000-000000000001";
const ccip = "extract_ccip_vector";
const embedding = "extract_embedding_vector";
const date = (revision: number) => new Date(1700000000000 + revision);
beforeAll(async () => {
	await retireTestJobs(db);
	services.registerJobRepository(repo);
	services.registerMediaRepository(repositories.media);
	services.registerSourceRepository(repositories.source);
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		name: "local",
		type: "local",
		connectionInfo: { path: "/unused" },
	});
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId,
		fileName: "a",
		filePath: "a",
		mediaType: "image",
		width: 1,
		height: 1,
	});
});
const law = "one-active-standalone-vector-per-revision";
const action = fc.constantFrom(
	"ccip",
	"embedding",
	"force",
	"auto",
	"modify",
	"finish",
	"cancel",
	"claim",
);
oracleProperty({
	id: law,
	law: {
		statement:
			"Equivalent manual and automatic requests share one active ID until terminal. Forced work, different models and newer media are independent.",
		authority: "Standalone vector queue admission (#619)",
		limits:
			"One media, sequential requests. Concurrent admission is tested on PostgreSQL.",
	},
	owns: [
		"packages/backend/src/api/routers/ai-router.ts#startCcipExtraction",
		"packages/backend/src/api/routers/ai-router.ts#startEmbeddingExtraction",
	],
	histories: {
		arbitrary: fc.array(action, { minLength: 2, maxLength: 12 }),
		runs: 25,
		fixedSeeds: [619],
		fixed: [
			{
				name: "repeat",
				history: [
					"ccip",
					"ccip",
					"auto",
					"claim",
					"ccip",
					"force",
					"modify",
					"ccip",
					"finish",
					"ccip",
				],
			},
			{
				name: "release",
				history: [
					"auto",
					"ccip",
					"cancel",
					"ccip",
					"embedding",
					"embedding",
					"claim",
					"finish",
					"embedding",
				],
			},
		],
	},
	model: (actions) => {
		let revision = 0;
		const active = new Map<string, number>();
		let next = 0;
		return actions.map((a) => {
			let id: number | null = null;
			if (a === "modify") revision++;
			else if (a === "cancel" || a === "finish") active.clear();
			else if (a !== "claim") {
				const key = [a === "auto" ? "ccip" : a, revision].join("/");
				const existing = active.get(key);
				if (existing === undefined) {
					id = next++;
					active.set(key, id);
				} else if (a !== "auto") id = existing;
			}
			return { id, count: active.size };
		});
	},
	driver: async (actions, observe) => {
		await db.delete(jobs);
		let revision = 0;
		await db.update(medias).set({ modifiedAt: date(0) });
		const ids = new Map<string, number>();
		for (const [index, a] of actions.entries()) {
			let jobId: string | undefined;
			if (a === "modify")
				await db.update(medias).set({ modifiedAt: date(++revision) });
			else if (a === "claim") await repo.claimPending(100);
			else if (a === "finish" || a === "cancel") {
				await repo.claimPending(100);
				for (const row of await db.select().from(jobs)) {
					if (row.status !== "in_progress") continue;
					if (a === "cancel") await repo.requestCancellation(row.id);
					await repo.finishAttempt(
						row.id,
						row.attemptCount,
						{
							status: "completed",
							result: null,
						},
						row.claimToken,
					);
				}
			} else if (a === "auto")
				jobId = (
					await repo.createIfUnique({
						type: ccip,
						mediaSourceId,
						payload: { mediaId },
					})
				)?.id;
			else {
				const input = { mediaSourceId, mediaId, force: a === "force" };
				jobId = (
					a === "embedding"
						? await call(aiRouter.startEmbeddingExtraction, input)
						: await call(aiRouter.startCcipExtraction, {
								...input,
								trackJob: true,
							})
				).jobId;
			}
			if (jobId && !ids.has(jobId)) ids.set(jobId, ids.size);
			const count = (await db.select().from(jobs)).filter(
				(j) => j.status === "pending" || j.status === "in_progress",
			).length;
			observe("admit " + index, { id: jobId ? ids.get(jobId) : null, count });
		}
	},
	check: (_history, trace, expected) => {
		for (const [index, value] of expected.entries()) {
			const violation = differs(
				"admit " + index,
				law,
				trace[index]?.value,
				value,
			);
			if (violation) return violation;
		}
		return pass;
	},
	calibrations: [
		{
			name: "duplicate active request",
			law,
			history: { fixed: "repeat" },
			corrupt: (trace) =>
				trace.map((entry, i) =>
					i === 1 ? { ...entry, value: { id: 1, count: 2 } } : entry,
				),
		},
	],
});

it.each([ccip, embedding])(
	"keeps separate source and parent identities for %s",
	async (type) => {
		await db.delete(jobs);
		const other = crypto.randomUUID();
		await db.insert(mediaSources).values({
			id: other,
			name: other,
			type: "local",
			connectionInfo: { path: "/unused" },
		});
		const request = { type, mediaSourceId, payload: { mediaId } };
		const first = await repo.create(request);
		expect(await repo.createIfUnique(request)).toBeNull();
		expect(
			(await repo.create({ ...request, mediaSourceId: other })).id,
		).not.toBe(first.id);
		const parent = await repo.create({
			type: "batch_ccip_parent",
			status: "in_progress",
		});
		expect(
			(await repo.create({ ...request, parentId: parent.id })).id,
		).not.toBe(first.id);
	},
);

it("rejects conflicting retries and does not accept a cancelling attempt as new work", async () => {
	await db.delete(jobs);
	const input = { mediaId, mediaSourceId, force: false, trackJob: true };
	const first = await call(aiRouter.startCcipExtraction, input);
	if (!first.jobId) throw new Error("Legacy adapter requires job ID");
	const [firstClaim] = await repo.claimPending(1);
	await repo.finishAttempt(
		first.jobId,
		1,
		{
			status: "failed",
			error: "fixture",
		},
		firstClaim.claimToken,
	);
	const second = await call(aiRouter.startCcipExtraction, input);
	if (!second.jobId) throw new Error("Legacy adapter requires job ID");
	await expect(
		call(jobsRouter.retry, { id: first.jobId }),
	).rejects.toMatchObject({ code: "CONFLICT" });
	expect((await repo.findById(first.jobId))?.status).toBe("failed");
	const [secondClaim] = await repo.claimPending(1);
	await repo.requestCancellation(second.jobId);
	await expect(call(aiRouter.startCcipExtraction, input)).rejects.toMatchObject(
		{ code: "CONFLICT" },
	);
	await repo.finishAttempt(
		second.jobId,
		1,
		{ status: "cancelled" },
		secondClaim.claimToken,
	);
	expect((await call(aiRouter.startCcipExtraction, input)).jobId).not.toBe(
		second.jobId,
	);
});

const writeLaw = "only-current-vector-worker-can-write";
oracleProperty({
	id: writeLaw,
	law: {
		statement:
			"A recovered, cancelled, finished or outdated worker cannot replace a committed vector, even with a later extraction time.",
		authority: "Vector write ownership (#619)",
		limits: "PGlite with synthetic vectors, no inference or filesystem writes.",
	},
	owns: [
		"packages/backend/src/ai/postgres-ccip-vector-store.ts#PostgresCcipVectorStore.upsertMany",
		"packages/backend/src/ai/postgres-embedding-store.ts#PostgresEmbeddingStore.upsert",
	],
	histories: {
		arbitrary: fc.record({
			type: fc.constantFrom(ccip, embedding),
			steps: fc.array(
				fc.constantFrom(
					"write",
					"reclaim",
					"old",
					"change",
					"cancel",
					"finish",
				),
				{ minLength: 1, maxLength: 8 },
			),
		}),
		runs: 15,
		fixedSeeds: [619],
		fixed: [
			{
				name: "late",
				history: {
					type: ccip,
					steps: ["reclaim", "write", "old", "cancel", "write"],
				},
			},
			{
				name: "changed",
				history: { type: embedding, steps: ["write", "change", "write"] },
			},
			{
				name: "terminal",
				history: {
					type: embedding,
					steps: ["reclaim", "write", "old", "finish", "write"],
				},
			},
		],
	},
	model: ({ steps }) => {
		let active = true,
			first = true,
			value = 0;
		return steps.map((step, i) => {
			if (step === "cancel" || step === "finish" || step === "change")
				active = false;
			if (step === "reclaim") first = false;
			const accepted =
				active && (step === "write" || (step === "old" && first));
			if (accepted) value = i + 1;
			return { accepted, value };
		});
	},
	driver: async ({ type, steps }, observe) => {
		await db.delete(jobs);
		await db.delete(ccipEmbeddings);
		await db.delete(imageEmbeddings);
		await db.update(medias).set({ modifiedAt: date(0) });
		const cs = new PostgresCcipVectorStore(db),
			es = new PostgresEmbeddingStore(db);
		const query = {
			model: CCIP_MODEL,
			embeddingVersion: CCIP_EMBEDDING_VERSION,
		};
		await repo.create({ type, mediaSourceId, payload: { mediaId } });
		const [first] = await repo.claimPending(1);
		let current = first;
		let terminal = false;
		for (const [i, step] of steps.entries()) {
			let accepted = false;
			if (step === "reclaim" && !terminal) {
				await db
					.update(jobs)
					.set({ leaseExpiresAt: new Date(0) })
					.where(eq(jobs.status, "in_progress"));
				await repo.requeueStaleInProgress();
				[current] = await repo.claimPending(1);
			} else if (step === "change")
				await db.update(medias).set({ modifiedAt: date(i + 1) });
			else if (step === "cancel" || step === "finish") {
				if (step === "cancel") await repo.requestCancellation(first.id);
				else
					await repo.finishAttempt(
						first.id,
						current.attemptCount ?? 0,
						{
							status: "completed",
							result: null,
						},
						current.claimToken,
					);
				terminal = true;
			} else if (step === "write" || step === "old") {
				const job = step === "old" ? first : current;
				const owner = {
					id: job.id,
					attemptCount: job.attemptCount ?? 0,
					claimToken: job.claimToken,
					mediaSourceId,
				};
				const vector = Array.from(
					{
						length:
							type === ccip
								? CCIP_VECTOR_DIMENSIONS
								: EMBEDDING_GEMMA_DIMENSIONS,
					},
					(_, j) => (j === 0 ? i + 1 : 0),
				);
				const record = { mediaId, mediaModifiedAt: date(0), vector };
				try {
					if (type === ccip)
						await cs.upsert(
							{
								...record,
								...query,
								mediaSourceId,
								extractedAt: date(100 + i),
							},
							owner,
						);
					else
						await es.upsert(
							{
								...record,
								version: EMBEDDING_GEMMA_VERSION,
								model: EMBEDDING_GEMMA_MODEL,
							},
							owner,
						);
					accepted = true;
				} catch (error) {
					if (!(
						error instanceof Error &&
						error.message === "Vector job no longer current"
					))
						throw error;
				}
			}
			const stored =
				type === ccip ? await cs.get(mediaId, query) : await es.get(mediaId);
			observe("write " + i, { accepted, value: stored?.vector[0] ?? 0 });
		}
	},
	check: (_history, trace, expected) => {
		for (const [i, value] of expected.entries()) {
			const violation = differs("write " + i, writeLaw, trace[i]?.value, value);
			if (violation) return violation;
		}
		return pass;
	},
	calibrations: [
		{
			name: "late owner overwrites",
			law: writeLaw,
			history: { fixed: "late" },
			corrupt: (trace) =>
				trace.map((entry, i) =>
					i === 2 ? { ...entry, value: { accepted: true, value: 3 } } : entry,
				),
		},
	],
});

const atomicLaw = "vector-and-attempt-commit-together";
oracleProperty({
	id: atomicLaw,
	law: {
		statement:
			"Inference alone is invisible. A vector and its terminal attempt commit together, or neither is published.",
		authority: "Worker output atomicity (#619)",
		limits: "PGlite, real vector stores, synthetic inference.",
	},
	owns: [
		"packages/backend/src/ai/postgres-ccip-vector-store.ts#PostgresCcipVectorStore.upsertMany",
		"packages/backend/src/ai/postgres-embedding-store.ts#PostgresEmbeddingStore.upsert",
	],
	histories: {
		arbitrary: fc.record({
			type: fc.constantFrom(ccip, embedding),
			action: fc.constantFrom(
				"commit",
				"cancel",
				"reclaim",
				"change",
				"rollback",
				"expire",
				"retry",
			),
		}),
		runs: 15,
		fixedSeeds: [619],
		fixed: [
			{ name: "rollback", history: { type: ccip, action: "rollback" } },
			{ name: "commit", history: { type: embedding, action: "commit" } },
			{
				name: "expire during write",
				history: { type: embedding, action: "expire" },
			},
			{ name: "reclaimed", history: { type: ccip, action: "reclaim" } },
		],
	},
	model: ({ action }) => ({
		before: false,
		after: action === "commit",
		status:
			action === "commit"
				? "completed"
				: action === "cancel"
					? "cancelled"
					: action === "retry"
						? "pending"
						: "in_progress",
		attempt: action === "reclaim" ? 2 : 1,
	}),
	driver: async ({ type, action }, observe) => {
		await db.delete(jobs);
		await db.delete(ccipEmbeddings);
		await db.delete(imageEmbeddings);
		await db.update(medias).set({ modifiedAt: date(0) });
		await repo.create({ type, mediaSourceId, payload: { mediaId } });
		const [first] = await repo.claimPending(1);
		const output: JobOutput = {};
		const owner = {
			id: first.id,
			attemptCount: 1,
			claimToken: first.claimToken,
			mediaSourceId,
			output,
		};
		const record = {
			mediaId,
			mediaModifiedAt: date(0),
			vector: Array.from(
				{
					length:
						type === ccip ? CCIP_VECTOR_DIMENSIONS : EMBEDDING_GEMMA_DIMENSIONS,
				},
				(_, i) => (i ? 0 : 1),
			),
		};
		if (type === ccip)
			await new PostgresCcipVectorStore(db).upsert(
				{
					...record,
					mediaSourceId,
					model: CCIP_MODEL,
					embeddingVersion: CCIP_EMBEDDING_VERSION,
					extractedAt: date(10),
				},
				owner,
			);
		else
			await new PostgresEmbeddingStore(db).upsert(
				{
					...record,
					model: EMBEDDING_GEMMA_MODEL,
					version: EMBEDDING_GEMMA_VERSION,
				},
				owner,
			);
		const visible = async () =>
			!!(
				await db.select().from(type === ccip ? ccipEmbeddings : imageEmbeddings)
			).length;
		const before = await visible();
		if (action === "cancel") await repo.requestCancellation(first.id);
		if (action === "change")
			await db.update(medias).set({ modifiedAt: date(1) });
		if (action === "reclaim") {
			await db.update(jobs).set({ leaseExpiresAt: new Date(0) });
			await repo.requeueStaleInProgress();
			await repo.claimPending(1);
		}
		const write = output.write;
		if (action === "rollback" || action === "expire")
			output.write = async (tx, queue) => {
				await write?.(tx, queue);
				if (action === "rollback")
					throw new Error("injected failure after write");
				await requireJobTransaction(tx)
					.update(jobs)
					.set({ leaseExpiresAt: new Date(0) });
			};
		try {
			await repo.finishAttempt(
				first.id,
				1,
				action === "retry"
					? { status: "failed", retryable: true, error: "temporary" }
					: { status: "completed", result: null },
				first.claimToken,
				output,
			);
		} catch (error) {
			if (
				!(error instanceof JobOutputError) ||
				!["change", "rollback"].includes(action)
			)
				throw error;
		}
		const row = await repo.findById(first.id);
		observe("finished", {
			before,
			after: await visible(),
			status: row?.status,
			attempt: row?.attemptCount,
		});
	},
	check: (_history, trace, expected) =>
		differs("finished", atomicLaw, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "partial commit",
			law: atomicLaw,
			history: { fixed: "rollback" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: { after: true } })),
		},
	],
});

const CHUNK_LAW = "ccip-commit-fresh-members";
oracleProperty({
	id: CHUNK_LAW,
	law: {
		statement:
			"A changed input invalidates only that member; retained vectors match successful request members.",
		authority: "#956",
		limits:
			"Two successful inferences, optionally a third failed inference, using PGlite.",
	},
	owns: [
		"packages/backend/src/ai/postgres-ccip-vector-store.ts#PostgresCcipVectorStore.upsertMany",
	],
	histories: {
		arbitrary: fc.record({
			failed: fc.boolean(),
			changed: fc.integer({ min: 0, max: 2 }),
		}),
		runs: 5,
		fixedSeeds: [619],
		fixed: [
			{ name: "mixed", history: { failed: true, changed: 1 } },
			{ name: "all inferred", history: { failed: false, changed: 1 } },
		],
	},
	model: ({ failed, changed }) => ({
		status: failed || changed ? "failed" : "completed",
		saved: 2 - changed,
		processed: 2 - changed,
		failed: Number(failed) + changed,
	}),
	driver: async ({ failed, changed }, observe) => {
		await db.delete(jobs);
		await db.delete(ccipEmbeddings);
		const extra = crypto.randomUUID();
		await db.insert(medias).values({
			id: extra,
			mediaSourceId,
			fileName: extra,
			filePath: extra,
			width: 1,
			height: 1,
			mediaType: "image",
			modifiedAt: date(0),
		});
		await db
			.update(medias)
			.set({ modifiedAt: date(0) })
			.where(eq(medias.id, mediaId));
		const ids = [mediaId, extra];
		const root = await repo.create({
			type: ccip,
			mediaSourceId,
			payload: { mediaIds: failed ? [...ids, crypto.randomUUID()] : ids },
		});
		await migrateSavedBatches(db);
		const children = await repo.claimPending(3);
		const store = new PostgresCcipVectorStore(db);
		for (const child of children) {
			const { mediaId: id } = child.payload as { mediaId: string };
			if (!ids.includes(id)) {
				await repo.finishAttempt(
					child.id,
					1,
					{ status: "failed", error: "one inference failed" },
					child.claimToken,
				);
				continue;
			}
			const output: JobOutput = {};
			const owner = await prepareVectorAttempt(
				child,
				mediaSourceId,
				[id],
				output,
			);
			await store.upsert(
				{
					mediaId: id,
					mediaSourceId,
					mediaModifiedAt: date(0),
					extractedAt: date(100),
					model: CCIP_MODEL,
					embeddingVersion: CCIP_EMBEDDING_VERSION,
					vector: Array.from({ length: CCIP_VECTOR_DIMENSIONS }, (_, i) =>
						i ? 0 : 1,
					),
				},
				owner,
			);
			if (ids.slice(0, changed).includes(id))
				await db
					.update(medias)
					.set({ modifiedAt: date(1) })
					.where(eq(medias.id, id));
			try {
				await repo.finishAttempt(
					child.id,
					1,
					{ status: "completed", result: null },
					child.claimToken,
					output,
				);
			} catch (error) {
				if (!(error instanceof JobOutputError)) throw error;
				await repo.finishAttempt(
					child.id,
					1,
					{ status: "failed", error: "stale" },
					child.claimToken,
				);
			}
		}
		const parent = await repo.findById(root.id);
		const progress = parent?.payload as { processed: number; failed: number };
		observe("commit", {
			status: parent?.status,
			saved: (await db.select().from(ccipEmbeddings)).length,
			processed: progress.processed,
			failed: progress.failed,
		});
		await db.delete(medias).where(eq(medias.id, extra));
	},
	check: (history, trace, expected) =>
		differs(
			"commit " + history.changed,
			CHUNK_LAW,
			trace[0]?.value,
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "drop sibling",
			law: CHUNK_LAW,
			history: { fixed: "mixed" },
			corrupt: (trace) =>
				trace.map((event) => ({ ...event, value: { saved: 0 } })),
		},
	],
});
it.each([ccip, embedding, "processMedia", "auto_tagging"])(
	"rejects manual retry of an obsolete %s revision",
	async (type) => {
		await db.delete(jobs);
		await db.update(medias).set({ modifiedAt: date(0) });
		await repo.create({
			type,
			mediaSourceId,
			payload: { mediaId, force: true, sourcePath: "/unused" },
		});
		const [job] = await repo.claimPending(1);
		await repo.finishAttempt(
			job.id,
			1,
			{ status: "failed", error: "fixture" },
			job.claimToken,
		);
		await db.update(medias).set({ modifiedAt: date(1) });
		await expect(call(jobsRouter.retry, { id: job.id })).rejects.toMatchObject({
			code: "CONFLICT",
		});
		expect((await repo.findById(job.id))?.status).toBe("failed");
	},
);

it("looks up canonical CCIP jobs using uppercase input", async () => {
	await db.delete(jobs);
	const id = "abcdefab-0000-4000-8000-000000000001";
	await db.insert(medias).values({
		id,
		mediaSourceId,
		fileName: "upper",
		filePath: "upper",
		mediaType: "image",
		width: 1,
		height: 1,
	});
	const input = { mediaId: id.toUpperCase(), mediaSourceId };
	const job = await call(aiRouter.startCcipExtraction, {
		...input,
		trackJob: true,
		force: false,
	});
	expect(await call(aiRouter.ccipVectorStatus, input)).toMatchObject({
		status: "processing",
		jobId: job.jobId,
	});
});

// Each parent owns its progress. Only one worker may compute the same image
// and model at once. Releasing one claim must leave the other parent runnable.
const overlapLaw = "overlapping-media-batch-claims";
oracleProperty({
	id: overlapLaw,
	law: {
		statement:
			"Two batches targeting one image share inference capacity for the same model. Cancellation or failure releases the slot and settles only its own parent.",
		authority: "Shared job execution and independent batch progress",
		limits:
			"PGlite, fixed single-image batches and worker pool claims. Measures exclusive ownership, not model output.",
	},
	owns: ["packages/db/src/repositories/run-claims.ts#createRunClaims"],
	histories: {
		arbitrary: fc.record({
			kind: fc.constantFrom(
				"embedding" as const,
				"ccip" as const,
				"tagging" as const,
			),
			grouped: fc.boolean(),
			outcome: fc.constantFrom(
				"failed" as const,
				"cancelled" as const,
				"completed" as const,
			),
			slots: fc.integer({ min: 2, max: 5 }),
		}),
		fixedSeeds: [620],
		runs: 10,
		fixed: [
			{
				name: "cancel one",
				history: {
					kind: "embedding",
					grouped: true,
					outcome: "cancelled",
					slots: 2,
				},
			},
			{
				name: "fail one",
				history: { kind: "ccip", grouped: false, outcome: "failed", slots: 3 },
			},
		],
	},
	model: ({ outcome }) => ({
		initial: 1,
		whileBusy: 0,
		remaining: 1,
		first: outcome,
		second: "completed",
	}),
	driver: async ({ kind, grouped, outcome, slots }, observe) => {
		await db.delete(jobs);
		const submit = () =>
			db.transaction((tx) =>
				createFixedMediaBatch(
					tx,
					{ kind },
					tx
						.select({
							id: medias.id,
							source: medias.mediaSourceId,
							name: medias.fileName,
						})
						.from(medias)
						.where(eq(medias.id, mediaId)),
				),
			);
		const parents = [await submit(), await submit()];
		const claim = () =>
			repo.claimPending(slots, {
				includeTypes: [{ embedding, ccip, tagging: "auto_tagging" }[kind]],
				poolLimit: slots,
				preferStandalone: true,
				groupAi: grouped,
			});
		const initial = await claim();
		const busy = await claim();
		const first = initial[0];
		const parent = parents.find(
			(p) =>
				p.id === (first.payload as { importBatchId: string }).importBatchId,
		);
		if (!parent) throw new Error("missing batch");
		const other = parents.find((p) => p !== parent);
		if (!other) throw new Error("missing second parent");
		if (outcome === "cancelled") await repo.requestCancellation(parent.id);
		await repo.finishAttempt(
			first.id,
			1,
			outcome === "failed"
				? { status: "failed", error: "fixture" }
				: { status: "completed", result: null },
			first.claimToken,
		);
		const remaining = await claim();
		for (const child of remaining)
			await repo.finishAttempt(
				child.id,
				1,
				{ status: "completed", result: null },
				child.claimToken,
			);
		observe("ownership", {
			initial: initial.length,
			whileBusy: busy.length,
			remaining: remaining.length,
			first: (await repo.findById(parent.id))?.status,
			second: (await repo.findById(other.id))?.status,
		});
	},
	check: (_, trace, expected) =>
		differs("ownership", overlapLaw, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "two concurrent owners",
			law: overlapLaw,
			history: { fixed: "cancel one" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						initial: 2,
						whileBusy: 0,
						remaining: 1,
						first: "cancelled",
						second: "completed",
					},
				})),
		},
	],
});
