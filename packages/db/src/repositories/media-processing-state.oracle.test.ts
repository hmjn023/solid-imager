import { mediaRegions, regionProcessingStates as regions } from "../schema";
import {
	claimRegionVector,
	completeRegionVector,
	failRegionVector,
	heartbeatRegionVector,
	recoverRegionVectors,
	requestRegionVector,
} from "./region-processing";
import type { MediaTask, MediaTaskKind } from "@solid-imager/core/processing";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, afterAll, expect, it } from "vitest";
import { activeRuns as jobs } from "../run-storage";
import {
	mediaSources,
	medias,
	mediaProcessingStates as states,
} from "../schema";
import { createTestDatabase } from "../tests/test-database";
import { createMediaProcessingStateRepository } from "./media-processing-state-repository";
import { requireJobTransaction } from "./job-lease";

let fixture: Awaited<ReturnType<typeof createTestDatabase>>;
const repo = createMediaProcessingStateRepository(() => fixture.database);
const SOURCE = crypto.randomUUID(),
	MEDIA = crypto.randomUUID();
const MODEL = {
	model: "model",
	modelRevision: "1",
	provider: "cpu",
	device: null,
};
const TASKS: MediaTask[] = [
	{
		kind: "metadata",
		schemaVersion: 1,
		positiveNodeTypes: [],
		negativeKeywords: [],
		negativeTags: [],
	},
	{
		kind: "thumbnail",
		schemaVersion: 1,
		directory: "thumb",
		size: 256,
		quality: 85,
	},
	{ kind: "tagging", schemaVersion: 1, ...MODEL, threshold: 0.5 },
	{
		kind: "ccip",
		schemaVersion: 1,
		...MODEL,
		embeddingVersion: 1,
		dimensions: 768,
	},
];
beforeAll(async () => {
	fixture = await createTestDatabase({ retireJobs: true });
	await fixture.database.insert(mediaSources).values({
		id: SOURCE,
		name: "test",
		type: "local",
		connectionInfo: { path: "/fixture" },
	});
	await fixture.database.insert(medias).values({
		id: MEDIA,
		mediaSourceId: SOURCE,
		fileName: "x",
		filePath: "x",
		mediaType: "image",
		width: 1,
		height: 1,
	});
});
afterAll(async () => {
	await fixture.client.close();
});

async function claim(kind: MediaTaskKind) {
	const current = await repo.claim([kind]);
	if (!current) throw new Error("Missing claim");
	return current;
}
const LAW = "isolated-media-task-revision";
oracleProperty({
	id: LAW,
	law: {
		statement:
			"Only the live attempt can publish. Superseding a task, retrying or reclaiming it preserves every sibling.",
		authority: "#620",
		limits:
			"PGlite with simulated clock deadlines. The PostgreSQL rehearsal covers overlapping transactions.",
	},
	owns: ["src/repositories/media-processing-state-repository.ts"],
	histories: {
		arbitrary: fc.record({
			index: fc.integer({ min: 0, max: 3 }),
			action: fc.constantFrom(
				"renew",
				"replace",
				"expire",
				"file",
				"retry",
				"fail",
			),
		}),
		runs: 12,
		fixedSeeds: [620],
		fixed: [
			{ name: "stale", history: { index: 0, action: "expire" } },
			{ name: "microsecond", history: { index: 1, action: "file" } },
			{ name: "retry", history: { index: 2, action: "retry" } },
			{ name: "replace", history: { index: 3, action: "replace" } },
			{ name: "manual", history: { index: 1, action: "fail" } },
		],
	},
	model: ({ action }) => ({
		first: action === "renew",
		writes: 1,
		siblings: 3,
		ready: true,
		attempts: ["retry", "expire"].includes(action) ? 2 : 1,
		jobs: 0,
	}),
	driver: async ({ index, action }, observe) => {
		const db = fixture.database;
		await db.delete(states);
		const task = TASKS[index];
		for (const spec of TASKS) await repo.request(MEDIA, spec);
		const old = await claim(task.kind);
		const duplicate = await repo.request(MEDIA, task);
		expect(duplicate.claimToken).toBe(old.claimToken);
		expect(await repo.claim([task.kind])).toBeNull();
		const where = eq(states.taskKind, task.kind);
		if (action === "renew") expect(await repo.heartbeat(old)).toBe(true);
		if (action === "replace")
			await repo.request(MEDIA, { ...task, schemaVersion: 2 });
		if (action === "file")
			await db
				.update(medias)
				.set({ modifiedAt: sql`modified_at+interval '1 microsecond'` });
		if (action === "expire") {
			await db
				.update(states)
				.set({ leaseExpiresAt: new Date(0) })
				.where(where);
			expect(await repo.heartbeat(old)).toBe(false);
			expect(await repo.recoverExpired(1)).toBe(1);
		}
		if (action === "retry" || action === "fail")
			expect(await repo.fail(old, "fixture", action === "retry")).toBe(true);
		if (action === "fail") {
			expect(await repo.retry(MEDIA, task.kind, "unrelated")).toBe(false);
			expect(await repo.retry(MEDIA, task.kind, old.requestedRevision)).toBe(
				true,
			);
		}
		if (action === "retry" || action === "expire") {
			expect(await repo.claim([task.kind])).toBeNull();
			const current = (await repo.list(MEDIA)).find(
				(row) => row.input.task.kind === task.kind,
			);
			expect(current?.lastError).toBeTruthy();
			expect(current?.availableAt).toBeInstanceOf(Date);
			await db
				.update(states)
				.set({ availableAt: new Date(0) })
				.where(where);
		}
		let writes = 0;
		const write = async () => {
			writes++;
		};
		const first = await repo.complete(old, write);
		if (action !== "renew") {
			const next = await claim(task.kind);
			expect(next.claimToken).not.toBe(old.claimToken);
			expect(await repo.heartbeat(old)).toBe(false);
			expect(await repo.fail(old, "late", true)).toBe(false);
			expect(await repo.complete(old, write)).toBe(false);
			expect(await repo.complete(next, write)).toBe(true);
		}
		const all = await repo.list(MEDIA);
		const final = all.find((row) => row.input.task.kind === task.kind);
		observe("result", {
			first,
			writes,
			siblings: all.filter(
				(row) => row.status === "pending" && row.attemptCount === 0,
			).length,
			ready:
				final?.status === "ready" &&
				final.completedRevision === final.requestedRevision,
			attempts: final?.attemptCount,
			jobs: (await db.select().from(jobs)).length,
		});
	},
	check: (history, trace, expected) =>
		differs(history.action, LAW, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "stale output",
			law: LAW,
			history: { fixed: "stale" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: { writes: 2 } })),
		},
	],
});

it("rolls back output when the deadline passes during publication", async () => {
	const db = fixture.database;
	await db.delete(states);
	await repo.request(MEDIA, TASKS[0]);
	const current = await claim("metadata");
	expect(
		await repo.complete(current, async (handle) => {
			const tx = requireJobTransaction(handle);
			await tx.update(medias).set({ description: "uncommitted" });
			await tx.update(states).set({ leaseExpiresAt: new Date(0) });
		}),
	).toBe(false);
	expect((await db.select().from(medias))[0].description).toBeNull();
	expect(await repo.heartbeat(current)).toBe(true);
});
it("bounds retries, preserves failed state and enforces FK, claim and status invariants", async () => {
	const db = fixture.database;
	await db.delete(states);
	await repo.request(MEDIA, TASKS[0]);
	for (let n = 1; n <= 4; n++) {
		await db.update(states).set({ availableAt: new Date(0) });
		const current = await claim("metadata");
		expect(await repo.fail(current, "busy", true)).toBe(true);
	}
	expect(await repo.request(MEDIA, TASKS[0])).toMatchObject({
		status: "failed",
		attemptCount: 4,
		availableAt: null,
		lastError: "busy",
	});
	await expect(db.update(states).set({ status: "ready" })).rejects.toThrow();
	await expect(
		db.update(states).set({ claimToken: crypto.randomUUID() }),
	).rejects.toThrow();
	await expect(db.update(states).set({ taskKind: "crop" })).rejects.toThrow();
	const [removed] = await db
		.delete(medias)
		.where(eq(medias.id, MEDIA))
		.returning();
	expect(await repo.list(MEDIA)).toEqual([]);
	await db.insert(medias).values(removed);
});

it("ignores key order but invalidates completed CCIP output on model change", async () => {
	await fixture.database.delete(states);
	await repo.request(MEDIA, TASKS[3]);
	const current = await claim("ccip");
	const reordered = {
		dimensions: 768,
		embeddingVersion: 1,
		...MODEL,
		schemaVersion: 1,
		kind: "ccip" as const,
	};
	expect(await repo.request(MEDIA, reordered)).toEqual(current);
	expect(await repo.complete(current, async () => {})).toBe(true);
	expect((await repo.request(MEDIA, reordered)).status).toBe("ready");
	const next = await repo.request(MEDIA, { ...reordered, modelRevision: "2" });
	expect(next.status).toBe("pending");
	expect(next.completedRevision).toBe(current.requestedRevision);
	expect(next.requestedRevision).not.toBe(current.requestedRevision);
});

it("shares one recovery limit across abandoned tickets and standalone work", async () => {
	const db = fixture.database;
	await db.delete(states);
	for (const task of TASKS) await repo.request(MEDIA, task);
	await db.update(states).set({ ticketId: crypto.randomUUID() });
	expect(await repo.recoverExpired(2)).toBe(2);
	expect(
		(await repo.list(MEDIA)).filter((row) => row.status === "failed"),
	).toHaveLength(2);
	expect(await repo.recoverExpired(2)).toBe(2);
	expect(await repo.recoverExpired(2)).toBe(0);
});

const SHARED = "processing-lease-recovery";
oracleProperty({
	id: SHARED,
	law: {
		statement:
			"A failed or expired attempt releases its lease. Only the current owner can publish, and the fourth failure exhausts retries for either target.",
		authority: "Shared processing state lifecycle",
		limits: "PGlite with forced deadlines and one CCIP task per target.",
	},
	owns: ["src/repositories/processing-state.ts"],
	histories: {
		arbitrary: fc.array(fc.constantFrom("expire", "fail"), {
			minLength: 0,
			maxLength: 4,
		}),
		runs: 5,
		fixedSeeds: [621],
		fixed: [
			{ name: "exhaust", history: ["expire", "fail", "expire", "fail"] },
			{ name: "recover", history: ["fail", "expire"] },
		],
	},
	model: (history) => {
		const terminal = {
			status: history.length === 4 ? "failed" : "ready",
			attemptCount: Math.min(4, history.length + 1),
			claimToken: null,
		};
		return {
			media: terminal,
			region: terminal,
			writes: history.length === 4 ? 0 : 2,
		};
	},
	driver: async (history, observe) => {
		const db = fixture.database;
		await db.delete(states);
		await db.delete(mediaRegions);
		const [region] = await db
			.insert(mediaRegions)
			.values({ mediaId: MEDIA, kind: "full", sourceModifiedAt: new Date() })
			.returning();
		await requestRegionVector(db, {
			...MODEL,
			regionId: region.id,
			mediaId: MEDIA,
			sourceId: SOURCE,
			sourceRevision: "1",
			revision: 1,
			box: [0, 0, 1, 1],
			kind: "ccip",
			embeddingVersion: 1,
			rendererVersion: 1,
			transparent: false,
		});
		await repo.request(MEDIA, TASKS[3]);
		let writes = 0;
		const write = async () => {
			writes++;
		};
		const stale: Array<() => Promise<void>> = [];
		for (let i = 0; i < 4; i++) {
			const media = await claim("ccip");
			const crop = await claimRegionVector(db, "ccip", 2);
			if (!crop) throw new Error("Missing region claim");
			const publish = async () => {
				await repo.complete(media, write);
				await db.transaction((tx) => completeRegionVector(tx, crop, write));
			};
			await repo.heartbeat(media);
			await heartbeatRegionVector(db, crop);
			for (const replay of stale) await replay();
			if (!history[i]) {
				await publish();
				await publish();
				break;
			}
			if (history[i] === "expire") {
				await db.update(states).set({ leaseExpiresAt: new Date(0) });
				await db.update(regions).set({ leaseExpiresAt: new Date(0) });
				await publish();
				await repo.recoverExpired(1);
				await recoverRegionVectors(db, 1);
			} else {
				await repo.fail(media, "transient", true);
				await failRegionVector(db, crop, "transient", true);
			}
			stale.push(publish);
			if (i < 3) {
				await db
					.update(states)
					.set({ availableAt: new Date(0) })
					.where(eq(states.status, "pending"));
				await db
					.update(regions)
					.set({ availableAt: new Date(0) })
					.where(eq(regions.status, "pending"));
			}
		}
		const snapshot = ({
			status,
			attemptCount,
			claimToken,
		}: typeof states.$inferSelect | typeof regions.$inferSelect) => ({
			status,
			attemptCount,
			claimToken,
		});
		observe("settled", {
			media: snapshot((await db.select().from(states))[0]),
			region: snapshot((await db.select().from(regions))[0]),
			writes,
		});
	},
	check: (_history, trace, expected) =>
		differs("settled", SHARED, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "double publish",
			law: SHARED,
			history: { fixed: "recover" },
			corrupt: (trace) =>
				trace.map((event) => ({ ...event, value: { writes: 4 } })),
		},
	],
});
