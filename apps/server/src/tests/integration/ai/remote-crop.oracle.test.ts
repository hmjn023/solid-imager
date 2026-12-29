import { type } from "arktype";
import {
	claimRegionVector,
	completeRegionVector,
	failRegionVector,
	requestRegionVector,
	recoverRegionVectors,
} from "@solid-imager/db";
import { regionProcessingStates as vectorStates } from "@solid-imager/db/schema";
import { nextRegionVector } from "@solid-imager/backend/jobs/region-vectors";
import type { JobOutput } from "@solid-imager/core/jobs";
import { getExecutor } from "@solid-imager/backend/db/executor";
import { and, eq, sql } from "drizzle-orm";
import { mediaProcessingStates } from "@solid-imager/db/schema";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { aiContract } from "@solid-imager/core/contract";
import { schemaConverter } from "@solid-imager/backend/api/schema-converter";
import { LazySmartCoercionHandlerPlugin } from "~/infrastructure/api/smart-coercion-plugin";
import { call, implement } from "@orpc/server";
import { defaultAppConfig } from "@solid-imager/core/config";
import {
	activeRuns as jobs,
	createRepositories,
	switchImports,
	switchRuntime,
} from "@solid-imager/db";
import { medias, mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import sharp from "sharp";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";

const remote = vi.fn(async (_input: { file: File; transparent: boolean }) => ({
	detections: [
		{
			label: "person",
			index: 0,
			bbox: { x1: 8, y1: 6, x2: 40, y2: 36 },
			score: 0.95,
			imageBase64: "preview",
			width: 32,
			height: 30,
		},
	],
}));
const segment = vi.fn((input: { file: File }) =>
	call(aiRouter.segmentRegion, input),
);
const handler = new OpenAPIHandler(
	{
		segmentRegion: implement(aiContract).segmentRegion.handler(({ input }) =>
			segment(input),
		),
		detectAndCropCharacters: implement(
			aiContract,
		).detectAndCropCharacters.handler(({ input }) => {
			if (!("file" in input)) throw new Error("Remote received local media ID");
			return remote(input);
		}),
	},
	{
		plugins: [
			new LazySmartCoercionHandlerPlugin({
				converters: [schemaConverter],
			}),
		],
	},
);
const gemma = vi.fn(async () =>
	Array.from({ length: 768 }, (_, i) => Number(i === 1)),
);
const ccip = vi.fn(async () => ({
	feature: Array.from({ length: 768 }, (_, i) => Number(i === 0)),
}));
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getConfigService: () => ({
			getConfig: () => ({
				...defaultAppConfig,
				jobs: {
					...defaultAppConfig.jobs,
					enableAutoTagging: true,
					enableAutoCcipExtraction: true,
				},
				ai: {
					...defaultAppConfig.ai,
					baseUrl: "https://inference.example.org",
				},
			}),
		}),
		getAiClient: () => ({ extractImageEmbedding: gemma }),
		getMediaRepository: () => repositories.media,
		getSourceRepository: () => repositories.source,
	},
}));
const repositories = createRepositories(() => db, console);
const mediaId = crypto.randomUUID(),
	mediaSourceId = crypto.randomUUID();
let root: string;
beforeAll(async () => {
	// Exercise the real producer, cancellation and worker after the storage cutover.
	await switchImports(db, "dedicated", 0);
	const prepared = await switchRuntime(db, "prepare", 0);
	await switchRuntime(db, "activate", prepared.epoch);
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const request = new Request(url, init);
		const { response } = await handler.handle(request, { prefix: "/api" });
		if (!response) throw new Error("No crop handler");
		return response;
	});
	root = await mkdtemp(join(tmpdir(), "crop-test-"));
	await sharp({
		create: { width: 80, height: 60, channels: 3, background: "white" },
	})
		.png()
		.toFile(join(root, "sample.png"));
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		name: "local",
		type: "local",
		connectionInfo: { path: root },
	});
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId,
		fileName: "sample.png",
		filePath: "sample.png",
		mediaType: "image",
		width: 80,
		height: 60,
	});
});
afterAll(async () => {
	vi.unstubAllGlobals();
	if (root) await rm(root, { recursive: true, force: true });
});
it("discards cancelled detection output and resumes the original review batch", async () => {
	const { processJob } =
		await import("@solid-imager/backend/services/job-dispatch-service");
	const batch = await call(aiRouter.startRegionDetection, {});
	expect(batch.total).toBe(1);
	expect(await call(aiRouter.startRegionDetection, {})).toEqual(batch);
	const queue = repositories.job;
	const [cancelled] = await queue.claimPending(1, {
		includeTypes: ["region_detection"],
	});
	const discarded: JobOutput = {};
	await processJob(cancelled, undefined, discarded);
	await queue.requestCancellation(batch.jobId);
	await queue.finishAttempt(
		cancelled.id,
		cancelled.attemptCount ?? 0,
		{ status: "completed", result: null },
		cancelled.claimToken,
		discarded,
	);
	expect(await call(aiRouter.listRegions, { mediaId })).toEqual([]);
	expect(await queue.retryFailedBatch(batch.jobId)).not.toBeNull();
	const [job] = await queue.claimPending(1, {
		includeTypes: ["region_detection"],
	});
	const output: JobOutput = {};
	await processJob(job, undefined, output);
	expect(await call(aiRouter.listRegions, { mediaId })).toEqual([]);
	await queue.finishAttempt(
		job.id,
		job.attemptCount ?? 0,
		{ status: "completed", result: null },
		job.claimToken,
		output,
	);
	const [parent] = await db.select().from(jobs).where(eq(jobs.id, batch.jobId));
	expect(parent).toMatchObject({
		status: "completed",
		payload: { total: 1, processed: 1, failed: 0 },
	});
	expect((await call(aiRouter.startRegionDetection, {})).total).toBe(0);
	const page = await call(aiRouter.listRegionReviews, { status: "ready" });
	expect(
		page.items.find((item) => item.mediaId === mediaId)?.boxes[0],
	).toMatchObject({ state: "candidate", x: expect.closeTo(0.1) });
});
const law = "remote-crop-profile";
oracleProperty({
	id: law,
	law: {
		statement:
			"Remote detection sends the local image as a file and preserves each requested transparency flag, defaulting to opaque.",
		authority: "#617",
		limits: "Real router, local file and PGlite. Remote inference is stubbed.",
	},
	owns: ["packages/backend/src/api/routers/ai-router.ts"],
	histories: {
		arbitrary: fc.array(fc.constantFrom(true, false, undefined), {
			minLength: 1,
			maxLength: 5,
		}),
		runs: 4,
		fixedSeeds: [617],
		fixed: [{ name: "toggle", history: [true, false, true, undefined] }],
	},
	model: (actions) => actions.map((flag) => flag ?? false),
	driver: async (actions, observe) => {
		for (const transparent of actions) {
			remote.mockClear();
			const detected = await call(aiRouter.detectAndCropCharacters, {
				mediaId,
				transparent,
			});
			const rows = await call(aiRouter.listRegions, { mediaId });
			expect(rows).toHaveLength(1);
			expect(rows[0].id).toBe(detected.detections[0].regionId);
			expect(rows[0]).not.toHaveProperty("imageBase64");
			expect(remote).toHaveBeenCalledTimes(1);
			const [input] = remote.mock.calls[0];
			expect(input.file.name).toBe("sample.png");
			expect(input.file.size).toBeGreaterThan(0);
			expect(input).not.toHaveProperty("mediaId");
			observe("sent", input.transparent);
		}
	},
	check: (actions, trace, model) =>
		differs(
			actions.join(","),
			law,
			trace.map((t) => t.value),
			model,
		) ?? pass,
	calibrations: [
		{
			name: "ignore transparency",
			law,
			history: { fixed: "toggle" },
			corrupt: (trace) => trace.map((t) => ({ ...t, value: false })),
		},
	],
});

const resubmitLaw = "region-extraction-after-cancellation";
oracleProperty({
	id: resubmitLaw,
	law: {
		statement:
			"Resubmitting a running extraction reuses it only while it can still publish output.",
		authority: "#965",
		limits:
			"PGlite with dedicated run storage and a claimed job, before cancellation settles.",
	},
	owns: ["packages/backend/src/jobs/region-tagging.ts#queueRegionTags"],
	histories: {
		arbitrary: fc.boolean(),
		runs: 2,
		fixedSeeds: [617],
		fixed: [
			{ name: "cancel", history: true },
			{ name: "active", history: false },
		],
	},
	model: (cancel) => ({ reused: !cancel, pending: cancel ? 1 : 0 }),
	driver: async (cancel, observe) => {
		const queue = repositories.job;
		const added = await call(aiRouter.changeRegion, {
			action: "add",
			mediaId,
			box: { x: 0, y: 0, width: 0.5, height: 0.5 },
			reason: "retry",
		});
		const row = added.find((r) => r.manualReason === "retry");
		if (!row) throw new Error("Missing retry region");
		const request = { targets: [row] };
		try {
			const initial = await call(aiRouter.queueRegionTags, request);
			const [running] = await queue.claimPending(1, {
				includeTypes: ["region_tagging"],
			});
			expect(running.id).toBe(initial.jobIds[0]);
			if (cancel) await queue.requestCancellation(running.id);
			const retried = await call(aiRouter.queueRegionTags, request);
			expect(await call(aiRouter.queueRegionTags, request)).toEqual(retried);
			const pending = await queue.claimPending(1, {
				includeTypes: ["region_tagging"],
			});
			if (pending.length) expect(pending[0].id).toBe(retried.jobIds[0]);
			observe("retry", {
				reused: retried.jobIds[0] === running.id,
				pending: pending.length,
			});
		} finally {
			await db
				.delete(jobs)
				.where(
					and(
						eq(jobs.type, "region_tagging"),
						sql`${jobs.payload}->>'id' = ${row.id}`,
					),
				);
			await call(aiRouter.changeRegion, { ...row, action: "delete" });
		}
	},
	check: (_, trace, expected) =>
		differs("retry", resubmitLaw, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "reuse cancelled",
			law: resubmitLaw,
			history: { fixed: "cancel" },
			corrupt: (trace) =>
				trace.map((event) => ({
					...event,
					value: { reused: true, pending: 0 },
				})),
		},
	],
});
const previewLaw = "region-preview-current-revision";
oracleProperty({
	id: previewLaw,
	law: {
		statement:
			"The same region ID renders the latest saved width after each crop edit.",
		authority: "#965",
		limits:
			"PGlite and real WebP rendering. Browser binding covered by media-regions.spec.ts.",
	},
	owns: ["packages/backend/src/services/region-render.ts#render"],
	histories: {
		arbitrary: fc.array(fc.integer({ min: 10, max: 75 }), {
			minLength: 1,
			maxLength: 4,
		}),
		runs: 3,
		fixedSeeds: [617],
		fixed: [{ name: "resize", history: [48, 24] }],
	},
	model: (widths) => widths,
	driver: async (widths, observe) => {
		const reason = "preview-resize";
		const added = await call(aiRouter.changeRegion, {
			action: "add",
			mediaId,
			box: { x: 0, y: 0, width: 1, height: 1 },
			reason,
		});
		const initial = added.find((row) => row.manualReason === reason);
		if (!initial) throw new Error("Missing region");
		const id = initial.id;
		let current: typeof initial = initial;
		try {
			for (const width of widths) {
				const edited = await call(aiRouter.changeRegion, {
					...current,
					action: "edit",
					box: { x: 0, y: 0, width: width / 80, height: 1 },
					reason,
				});
				const fresh = edited.find((row) => row.id === id);
				if (!fresh) throw new Error("Missing edited region");
				current = fresh;
				const crop = await call(aiRouter.renderRegion, {
					...current,
					transparent: false,
				});
				observe(
					"width",
					(await sharp(Buffer.from(crop.imageBase64, "base64")).metadata())
						.width,
				);
			}
		} finally {
			await call(aiRouter.changeRegion, { ...current, action: "delete" });
		}
	},
	check: (_, trace, expected) =>
		differs(
			"width",
			previewLaw,
			trace.map((event) => event.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "stale crop",
			law: previewLaw,
			history: { fixed: "resize" },
			corrupt: (trace) => trace.map((event) => ({ ...event, value: 48 })),
		},
	],
});
it.each([
	["false", 200],
	["invalid", 400],
] as const)("validates multipart transparent=%s", async (value, status) => {
	remote.mockClear();
	const form = new FormData();
	form.set("file", new File(["test"], "sample.png"));
	form.set("transparent", value);
	const response = await fetch(
		"https://inference.example.org/api/ai/character-crops",
		{ method: "POST", body: form },
	);
	expect(response.status).toBe(status);
	if (status === 200) expect(remote.mock.calls[0][0].transparent).toBe(false);
	else expect(remote).not.toHaveBeenCalled();
});

it("filters unsynchronized replacements and allows only revision-guarded removal", async () => {
	const path = join(root, "replacement.png");
	const id = crypto.randomUUID();
	async function write(background: string) {
		await sharp({ create: { width: 80, height: 60, channels: 3, background } })
			.png()
			.toFile(path);
	}
	await write("white");
	await db.insert(medias).values({
		id,
		mediaSourceId,
		fileName: "replacement.png",
		filePath: "replacement.png",
		mediaType: "image",
		width: 80,
		height: 60,
	});
	const [row] = await call(aiRouter.changeRegion, {
		action: "add",
		mediaId: id,
		reason: "manual",
		box: { x: 0, y: 0, width: 1, height: 1 },
	});
	const search = async () =>
		(
			await call(aiRouter.searchRegions, {
				targets: [],
				sameRegion: true,
				offset: 0,
				rating: 0,
				favorite: false,
			})
		).map((r) => r.id);
	expect(await search()).toContain(row.id);
	await write("black");
	expect(await search()).not.toContain(row.id);
	await expect(
		call(aiRouter.changeRegion, { ...row, action: "state", state: "excluded" }),
	).rejects.toThrow();
	await expect(
		call(aiRouter.changeRegion, {
			...row,
			action: "delete",
			revision: row.revision + 1,
		}),
	).rejects.toThrow();
	expect(
		await call(aiRouter.changeRegion, { ...row, action: "delete" }),
	).toEqual([]);
});

it("preserves edits and exclusions, fences stale writes and materializes only on request", async () => {
	await call(aiRouter.detectAndCropCharacters, { mediaId });
	const [first] = await call(aiRouter.listRegions, { mediaId });
	const [edited] = await call(aiRouter.changeRegion, {
		...first,
		action: "edit",
		reason: "trim",
		box: { x: 0.5, y: 0, width: 0.5, height: 1 },
	});
	await expect(
		call(aiRouter.changeRegion, { ...first, action: "delete" }),
	).rejects.toThrow();
	const [excluded] = await call(aiRouter.changeRegion, {
		...edited,
		action: "state",
		state: "excluded",
	});
	await call(aiRouter.detectAndCropCharacters, { mediaId });
	expect(await call(aiRouter.listRegions, { mediaId })).toEqual([excluded]);
	const rows = await call(aiRouter.changeRegion, {
		action: "add",
		mediaId,
		box: { x: 0, y: 0, width: 0.5, height: 1 },
		reason: "missing",
	});
	const manual = rows.find((r) => r.kind === "manual");
	if (!manual) throw new Error("missing manual region");
	const crop = await call(aiRouter.renderRegion, {
		...manual,
		transparent: false,
	});
	expect([crop.width, crop.height]).toEqual([40, 60]);
	// Simulate the watcher winning registration while materialization waits.
	const suffix = crypto.randomUUID();
	const fileName = `crop-${suffix}.${crop.format}`;
	const [watched] = await db
		.insert(medias)
		.values({
			mediaSourceId,
			fileName,
			filePath: fileName,
			width: 0,
			height: 0,
			mediaType: "image",
		})
		.returning();
	const uuid = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(suffix);
	const { mediaId: child } = await call(aiRouter.materializeRegion, {
		...manual,
		transparent: false,
	}).finally(() => uuid.mockRestore());
	expect(child).toBe(watched.id);
	expect((await repositories.media.findById(child))?.width).toBe(40);
	const tasks = await db
		.select()
		.from(mediaProcessingStates)
		.where(eq(mediaProcessingStates.mediaId, child));
	expect(tasks.map((row) => row.taskKind).sort()).toEqual([
		"ccip",
		"metadata",
		"tagging",
		"thumbnail",
	]);
	expect(tasks.every((row) => row.status === "pending")).toBe(true);
	await call(aiRouter.changeRegion, { ...manual, action: "delete" });
	await call(aiRouter.changeRegion, {
		...excluded,
		action: "state",
		state: "candidate",
	});
});

it("keeps rejected and manual labels across inference and scopes intersections to one person", async () => {
	const { changeRegion } = await import("@solid-imager/db");
	const { regionSource } =
		await import("@solid-imager/backend/services/region-source");
	const source = await regionSource(mediaId);
	const add = async (x: number) => {
		const rows = await call(aiRouter.changeRegion, {
			mediaId,
			action: "add",
			reason: "manual",
			box: { x, y: 0, width: 0.5, height: 1 },
		});
		const row = rows.find((r) => r.kind === "manual" && r.box.x === x);
		if (!row) throw new Error("Missing region");
		return row;
	};
	const first = await add(0),
		second = await add(0.5);
	const tag = async (row: typeof first, name: string) => {
		const rows = await changeRegion(
			db,
			source,
			{ ...row, action: "tag" },
			{
				general: { [name]: 0.95 },
				character: {},
				attributes: {},
				ips: [],
				ips_mapping: {},
			},
		);
		const updated = rows.find((r) => r.id === row.id);
		if (!updated) throw new Error("Missing region");
		return updated;
	};
	const a = await tag(first, "blonde"),
		b = await tag(second, "black hair");
	const criteria = {
		targets: [a.links[0], b.links[0]],
		offset: 0,
		favorite: false,
		rating: 0,
	};
	expect(
		await call(aiRouter.searchRegions, { ...criteria, sameRegion: true }),
	).toHaveLength(0);
	expect(
		await call(aiRouter.searchRegions, { ...criteria, sameRegion: false }),
	).toHaveLength(2);
	for (const row of [a, b]) {
		const rows = await call(aiRouter.changeRegion, {
			...row,
			action: "link",
			kind: "tag",
			targetId: row.links[0].id,
			remove: row === a,
		});
		const updated = rows.find((r) => r.id === row.id);
		if (!updated) throw new Error("Missing region");
		const refreshed = await tag(updated, row.links[0].name);
		expect(refreshed.links.map((item) => item.origin)).toEqual(
			row === a ? [] : ["manual"],
		);
		await call(aiRouter.changeRegion, { ...refreshed, action: "delete" });
	}
});

it("returns transient file previews without region IDs or writes", async () => {
	const { nativeInferenceProcess } =
		await import("@solid-imager/backend/ai/native-inference-process");
	const spy = vi
		.spyOn(nativeInferenceProcess, "call")
		.mockResolvedValueOnce([
			{ label: "person", score: 0.98, bbox: { x1: 0, y1: 0, x2: 25, y2: 20 } },
		]);
	const before = await call(aiRouter.listRegions, { mediaId });
	try {
		const file = new File(
			[await Bun.file(join(root, "sample.png")).arrayBuffer()],
			"preview.png",
		);
		const output = await call(aiRouter.detectAndCropCharacters, { file });
		expect(output.detections[0].width).toBe(25);
		expect(output.detections[0]).not.toHaveProperty("regionId");
		expect(await call(aiRouter.listRegions, { mediaId })).toEqual(before);
	} finally {
		spy.mockRestore();
	}
});

vi.mock("@solid-imager/backend/services/tagging-service", () => ({
	taggingService: {
		getCcipFeature: () => ccip(),
		getTags: async () => ({
			general: { "fixture-old": 0.3 },
			character: { "fixture-person": 0.85 },
			ips: ["fixture-work"],
			attributes: { "fixture-old": "general" },
			ips_mapping: { "fixture-person": ["fixture-work"] },
		}),
	},
}));
it("queues only registered regions and fences reclaimed tag outputs", async () => {
	const { processJob } =
		await import("@solid-imager/backend/services/job-dispatch-service");
	const {
		tags,
		tagNameRedirects,
		characterIps,
		mediaTags,
		mediaCharacters,
		mediaIps,
	} = await import("@solid-imager/db/schema");
	const [canonical] = await db
		.insert(tags)
		.values({ name: "fixture" })
		.returning();
	await db
		.insert(tagNameRedirects)
		.values({ name: "fixture-old", tagId: canonical.id });
	const queue = createRepositories(getExecutor, console).job;
	await call(aiRouter.detectAndCropCharacters, { mediaId });
	const [candidate] = await call(aiRouter.listRegions, { mediaId });
	const status = () =>
		call(aiRouter.regionSimilarityStatus, { mediaId, id: candidate.id });
	expect(await status()).toEqual({ status: "missing" });
	const inputs = { targets: [candidate] };
	await expect(call(aiRouter.queueRegionTags, inputs)).rejects.toThrow();
	const { ccipEmbeddings, regionImageEmbeddings, imageEmbeddings } =
		await import("@solid-imager/db/schema");
	const extraction = { ccip: true, gemma2: true, pixai: true };
	const result = await call(aiRouter.queueRegionTags, {
		targets: [candidate, candidate],
		register: true,
		extraction,
	});
	const [row] = await call(aiRouter.listRegions, { mediaId });
	expect(row.state).toBe("registered");
	expect(await status()).toEqual({ status: "pending" });
	const request = { targets: [row, row], extraction };
	expect(
		await call(aiRouter.queueRegionTags, {
			targets: [row],
			extraction: { ...extraction, pixai: false },
		}),
	).toEqual({ jobIds: [] });
	expect(result.jobIds).toHaveLength(1);
	expect(await call(aiRouter.queueRegionTags, request)).toEqual(result);
	const [old] = await queue.claimPending(1, {
		includeTypes: ["region_tagging"],
	});
	const output: JobOutput = {};
	await processJob(old, undefined, output);
	await db
		.update(jobs)
		.set({ leaseExpiresAt: new Date(0) })
		.where(eq(jobs.id, old.id));
	await queue.requeueStaleInProgress();
	const [current] = await queue.claimPending(1, {
		includeTypes: ["region_tagging"],
	});
	await queue.finishAttempt(
		old.id,
		old.attemptCount ?? 0,
		{ status: "completed", result: null },
		old.claimToken,
		output,
	);
	expect((await call(aiRouter.listRegions, { mediaId }))[0].links).toEqual([]);
	for (const table of [ccipEmbeddings, regionImageEmbeddings]) {
		expect(
			await db.select().from(table).where(eq(table.regionId, row.id)),
		).toEqual([]);
	}
	const accepted: JobOutput = {};
	await processJob(current, undefined, accepted);
	await queue.finishAttempt(
		current.id,
		current.attemptCount ?? 0,
		{ status: "completed", result: null },
		current.claimToken,
		accepted,
	);
	for (const kind of ["gemma2", "ccip"] as const) {
		const run = await nextRegionVector(kind, 1);
		if (!run) throw new Error("Missing independent region task");
		await run();
		expect(await status()).toEqual({
			status: "ready",
			model: kind === "ccip" ? "ccip" : "embeddinggemma2",
		});
	}
	const [cv] = await db
		.select()
		.from(ccipEmbeddings)
		.where(eq(ccipEmbeddings.regionId, row.id));
	const [gv] = await db
		.select()
		.from(regionImageEmbeddings)
		.where(eq(regionImageEmbeddings.regionId, row.id));
	expect(cv.embedding.slice(0, 2)).toEqual([1, 0]);
	expect(gv.embedding.slice(0, 2)).toEqual([0, 1]);
	expect(
		await db
			.select()
			.from(imageEmbeddings)
			.where(eq(imageEmbeddings.mediaId, mediaId)),
	).toEqual([]);
	const [queued] = await call(aiRouter.listRegions, { mediaId });
	expect(queued.links).toMatchObject([
		{
			kind: "tag",
			id: canonical.id,
			name: "fixture",
			origin: "ai",
			confidence: expect.closeTo(0.3),
		},
		{
			kind: "character",
			name: "fixture-person",
			origin: "ai",
			confidence: expect.closeTo(0.85),
		},
		{ kind: "ip", name: "fixture-work", origin: "ai", confidence: null },
	]);
	const [single] = await call(aiRouter.changeRegion, {
		...queued,
		action: "tag",
	});
	expect(single.links).toEqual(queued.links);
	expect(
		await db
			.select()
			.from(characterIps)
			.where(eq(characterIps.characterId, queued.links[1].id)),
	).toEqual([
		{ characterId: queued.links[1].id, ipId: queued.links[2].id, source: "AI" },
	]);
	expect(
		await db.select().from(tags).where(eq(tags.id, canonical.id)),
	).toMatchObject([{ attribute: "general" }]);
	expect(
		await db.select().from(tags).where(eq(tags.name, "fixture-old")),
	).toEqual([]);
	for (const table of [mediaTags, mediaCharacters, mediaIps]) {
		expect(
			await db.select().from(table).where(eq(table.mediaId, mediaId)),
		).toEqual([]);
	}
	await db
		.insert(mediaTags)
		.values({ mediaId, tagId: canonical.id, source: "AI", confidence: 0.8 });
	await call(aiRouter.changeRegion, { ...single, action: "promote" });
	await db.transaction((tx) =>
		createRepositories(getExecutor, console).media.clearAiAssociations(
			mediaId,
			tx,
		),
	);
	expect(
		await db.select().from(mediaTags).where(eq(mediaTags.mediaId, mediaId)),
	).toMatchObject([
		{ tagId: canonical.id, source: "manual", confidence: null },
	]);
});

it("rejects PixAI publication if the original changes after preparation", async () => {
	const { prepareRegionTags } =
		await import("@solid-imager/backend/jobs/region-tagging");
	const [row] = await call(aiRouter.listRegions, { mediaId });
	const output: JobOutput = {};
	await prepareRegionTags(row, mediaSourceId, output);
	const write = output.write;
	if (!write) throw new Error("Missing PixAI output");
	const file = join(root, "sample.png");
	await rename(file, file + ".original");
	try {
		await sharp({
			create: { width: 80, height: 60, channels: 3, background: "black" },
		})
			.png()
			.toFile(file);
		await expect(
			db.transaction((tx) => write(tx, repositories.job)),
		).rejects.toThrow("Image changed");
	} finally {
		await rename(file + ".original", file);
	}
	expect((await call(aiRouter.listRegions, { mediaId }))[0]).toEqual(row);
});

const taggingLaw = "region-pixai-crop-identity";
oracleProperty({
	id: taggingLaw,
	law: {
		statement:
			"PixAI survives metadata edits but cannot publish across changed crop pixels.",
		authority: "#966",
		limits:
			"PGlite with claimed jobs and fake inference, before preparation or before publication.",
	},
	owns: ["packages/backend/src/jobs/region-tagging.ts#prepareRegionTags"],
	histories: {
		arbitrary: fc.record({ prepared: fc.boolean(), edit: fc.boolean() }),
		runs: 2,
		fixedSeeds: [966],
		fixed: [
			{ name: "queued metadata", history: { prepared: false, edit: false } },
			{ name: "running metadata", history: { prepared: true, edit: false } },
			{ name: "queued crop", history: { prepared: false, edit: true } },
			{ name: "running crop", history: { prepared: true, edit: true } },
		],
	},
	model: ({ edit }) => ({ tagged: !edit, favorite: !edit }),
	driver: async ({ prepared, edit }, observe) => {
		const { processJob } =
			await import("@solid-imager/backend/services/job-dispatch-service");
		const queue = createRepositories(getExecutor, console).job;
		const added = await call(aiRouter.changeRegion, {
			mediaId,
			action: "add",
			reason: "pixai",
			box: { x: 0, y: 0, width: 0.5, height: 0.5 },
		});
		const row = added.find((r) => r.manualReason === "pixai");
		if (!row) throw new Error("Missing region");
		try {
			const initial = await call(aiRouter.queueRegionTags, { targets: [row] });
			const output: JobOutput = {};
			const prepare = async () => {
				const [job] = await queue.claimPending(1, {
					includeTypes: ["region_tagging"],
				});
				expect(job.id).toBe(initial.jobIds[0]);
				await processJob(job, undefined, output);
				return job;
			};
			const running = prepared ? await prepare() : null;
			const rows = await call(
				aiRouter.changeRegion,
				edit
					? {
							...row,
							action: "edit",
							reason: "crop",
							box: { x: 0.5, y: 0, width: 0.5, height: 0.5 },
						}
					: {
							...row,
							action: "metadata",
							metadata: {
								label: "edited",
								description: "",
								favorite: true,
								rating: 3,
							},
						},
			);
			const updated = rows.find((r) => r.id === row.id);
			if (!updated) throw new Error("Missing updated region");
			if (!edit)
				expect(
					await call(aiRouter.queueRegionTags, { targets: [updated] }),
				).toEqual(initial);
			const publish = async () => {
				const job = running ?? (await prepare());
				await queue.finishAttempt(
					job.id,
					job.attemptCount ?? 0,
					{ status: "completed", result: null },
					job.claimToken,
					output,
				);
			};
			if (edit && prepared)
				await expect(publish()).rejects.toMatchObject({
					cause: { message: "Stale region" },
				});
			else if (edit) await expect(publish()).rejects.toThrow("Stale region");
			else await publish();
			const latest = (await call(aiRouter.listRegions, { mediaId })).find(
				(r) => r.id === row.id,
			);
			observe("published", {
				tagged: latest?.links.some((link) => link.kind === "tag"),
				favorite: latest?.favorite,
			});
		} finally {
			await db
				.delete(jobs)
				.where(
					and(
						eq(jobs.type, "region_tagging"),
						sql`${jobs.payload}->>'id' = ${row.id}`,
					),
				);
			const current = (await call(aiRouter.listRegions, { mediaId })).find(
				(r) => r.id === row.id,
			);
			if (current)
				await call(aiRouter.changeRegion, { ...current, action: "delete" });
		}
	},
	check: (_, trace, expected) =>
		differs("published", taggingLaw, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "drop metadata request",
			law: taggingLaw,
			history: { fixed: "running metadata" },
			corrupt: (trace) =>
				trace.map((e) => ({ ...e, value: { tagged: false, favorite: true } })),
		},
	],
});

it("saves without inference and retries vector states without replacing tags", async () => {
	const { ccipEmbeddings, regionImageEmbeddings } =
		await import("@solid-imager/db/schema");
	const { listProcessing, retryProcessing, processingSummary } =
		await import("@solid-imager/backend/services/media-state-service");
	const [row] = await call(aiRouter.listRegions, { mediaId });
	const extraction = { ccip: false, gemma2: false, pixai: false };
	expect(
		await call(aiRouter.queueRegionTags, {
			targets: [row],
			register: true,
			extraction,
		}),
	).toEqual({ jobIds: [] });
	gemma.mockClear();
	ccip.mockClear();
	for (const model of ["ccip", "gemma2"] as const) {
		// A fresh explicit retry of one failed model must not touch the other.
		await db
			.update(vectorStates)
			.set({ status: "failed", lastError: "fixture" })
			.where(
				and(
					eq(vectorStates.regionId, row.id),
					eq(vectorStates.taskKind, model),
				),
			);
		const page = await listProcessing({
			regions: true,
			mediaId,
			offset: 0,
			status: "failed",
		});
		const [item] = page.items;
		expect(item).toMatchObject({
			regionId: row.id,
			kind: model,
			failure: "processing",
		});
		const before = await processingSummary();
		expect(before.regions.failed).toBeGreaterThan(0);
		expect(await retryProcessing(item)).toBe(true);
		expect((await processingSummary()).regions.failed).toBe(
			before.regions.failed - 1,
		);
		expect(await retryProcessing(item)).toBe(false);
		const run = await nextRegionVector(model, 1);
		if (!run) throw new Error("Missing vector retry");
		await run();
		expect(
			(
				await listProcessing({
					regions: true,
					mediaId,
					offset: 0,
					status: "ready",
				})
			).items,
		).toHaveLength(2);
		const [same] = await call(aiRouter.listRegions, { mediaId });
		expect(same.links).toEqual(row.links);
		expect(same.revision).toBe(row.revision);
	}
	expect(gemma).toHaveBeenCalledTimes(1);
	expect(ccip).toHaveBeenCalledTimes(1);
	await call(aiRouter.changeRegion, {
		...row,
		action: "edit",
		box: { x: 0, y: 0, width: 0.5, height: 0.5 },
		reason: "new crop",
	});
	for (const table of [ccipEmbeddings, regionImageEmbeddings])
		expect(
			await db.select().from(table).where(eq(table.regionId, row.id)),
		).toEqual([]);
});

const vectorLaw = "region-vector-fencing";
oracleProperty({
	id: vectorLaw,
	law: {
		statement:
			"A superseded or expired crop claim cannot publish a vector or change another model's state.",
		authority: "#620",
		limits:
			"Real PGlite, fake inference; token and revision races are replayed deterministically.",
	},
	owns: ["packages/backend/src/jobs/region-vectors.ts"],
	histories: {
		arbitrary: fc.boolean(),
		runs: 2,
		fixedSeeds: [620],
		fixed: [
			{ name: "lease", history: false },
			{ name: "revision", history: true },
		],
	},
	model: () => ({ written: false, ccip: "ready", gemma2: "pending" }),
	driver: async (replace, observe) => {
		const added = await call(aiRouter.changeRegion, {
			mediaId,
			action: "add",
			reason: "fence",
			box: { x: 0, y: 0, width: 0.5, height: 0.5 },
		});
		const row = added.find((r) => r.manualReason === "fence");
		if (!row) throw new Error("Missing region");
		try {
			const request = {
				targets: [row],
				extraction: { ccip: true, gemma2: true, pixai: false },
			};
			expect(await call(aiRouter.queueRegionTags, request)).toEqual({
				jobIds: [],
			});
			const old = await claimRegionVector(db, "ccip", 1);
			if (!old) throw new Error("Missing claim");
			expect(await claimRegionVector(db, "gemma2", 1)).toBeNull();
			const key = and(
				eq(vectorStates.regionId, row.id),
				eq(vectorStates.taskKind, "ccip"),
			);
			if (replace) {
				await requestRegionVector(db, {
					...old.input,
					modelRevision: "replacement",
				});
			} else {
				await db
					.update(vectorStates)
					.set({ leaseExpiresAt: new Date(0) })
					.where(key);
				expect(await recoverRegionVectors(db, 10)).toBe(1);
				await call(aiRouter.queueRegionTags, request);
				expect(await claimRegionVector(db, "ccip", 1)).toBeNull();
				await db
					.update(vectorStates)
					.set({ availableAt: new Date(0) })
					.where(key);
			}
			const current = await claimRegionVector(db, "ccip", 1);
			if (!current) throw new Error("Missing replacement");
			expect(current.attemptCount).toBe(replace ? 1 : 2);
			let written = false;
			await db.transaction((tx) =>
				completeRegionVector(tx, old, async () => {
					written = true;
				}),
			);
			await failRegionVector(db, old, "old", false);
			expect(
				await db.transaction((tx) =>
					completeRegionVector(tx, current, async () => {}),
				),
			).toBe(true);
			const rows = await db
				.select()
				.from(vectorStates)
				.where(eq(vectorStates.regionId, row.id));
			observe("result", {
				written,
				...Object.fromEntries(rows.map((r) => [r.taskKind, r.status])),
			});
		} finally {
			await call(aiRouter.changeRegion, { ...row, action: "delete" });
			expect(
				await db
					.select()
					.from(vectorStates)
					.where(eq(vectorStates.regionId, row.id)),
			).toHaveLength(0);
		}
	},
	check: (_, trace, model) =>
		differs("claim", vectorLaw, trace[0]?.value, model) ?? pass,
	calibrations: [
		{
			name: "permit stale write",
			law: vectorLaw,
			history: { fixed: "lease" },
			corrupt: (trace) =>
				trace.map((e) => ({ ...e, value: { written: true } })),
		},
	],
});

it("carries running and pending vectors across metadata edits", async () => {
	const [row] = await call(aiRouter.listRegions, { mediaId });
	await call(aiRouter.queueRegionTags, {
		targets: [row],
		extraction: { ccip: true, gemma2: true, pixai: false },
	});
	const stale = await claimRegionVector(db, "ccip", 1);
	if (!stale) throw new Error("Expected running CCIP");
	const [updated] = await call(aiRouter.changeRegion, {
		...row,
		action: "metadata",
		metadata: { label: "edited", description: "", favorite: true, rating: 4 },
	});
	await failRegionVector(db, stale, "Stale region", false);
	for (const model of ["ccip", "gemma2"] as const) {
		const claim = await claimRegionVector(db, model, 1);
		expect(claim?.input.revision).toBe(updated.revision);
		if (claim) await failRegionVector(db, claim, "fixture", false);
	}
});

it("requeues changed model inputs and respects the retry budget for the same revision", async () => {
	const { runRegionVector } =
		await import("@solid-imager/backend/jobs/region-vectors");
	const [row] = await call(aiRouter.listRegions, { mediaId });
	const request = {
		targets: [row],
		extraction: { ccip: true, gemma2: false, pixai: false },
	};
	await call(aiRouter.queueRegionTags, request);
	const initial = await claimRegionVector(db, "ccip", 1);
	if (!initial) throw new Error("Expected queued region");
	const status = () =>
		call(aiRouter.regionSimilarityStatus, { mediaId, id: row.id });
	expect(await status()).toEqual({ status: "pending" });
	await requestRegionVector(db, {
		...initial.input,
		modelRevision: "old-model",
	});
	const stale = await claimRegionVector(db, "ccip", 1);
	if (!stale) throw new Error("Expected stale model");
	await runRegionVector(stale);
	const key = and(
		eq(vectorStates.regionId, row.id),
		eq(vectorStates.taskKind, "ccip"),
	);
	for (let attempt = 1; attempt <= 4; attempt++) {
		const claim = await claimRegionVector(db, "ccip", 1);
		if (!claim) throw new Error("Expected retry");
		expect(claim.requestedRevision).toBe(initial.requestedRevision);
		expect(claim.attemptCount).toBe(attempt);
		await failRegionVector(db, claim, "ETIMEDOUT", true);
		if (attempt < 4) {
			await call(aiRouter.queueRegionTags, request);
			expect(await claimRegionVector(db, "ccip", 1)).toBeNull();
			await db
				.update(vectorStates)
				.set({ availableAt: new Date(0) })
				.where(key);
		}
	}
	expect(await db.select().from(vectorStates).where(key)).toMatchObject([
		{ status: "failed", attemptCount: 4, availableAt: null },
	]);
	expect(await status()).toEqual({ status: "failed" });
});

it("drains independent region vectors after a worker restart without a generic job", async () => {
	const { JobWorker } = await import("@solid-imager/backend/jobs/job-worker");
	const { mediaTasks } = await import("@solid-imager/backend/jobs/media-tasks");
	const { listProcessing } =
		await import("@solid-imager/backend/services/media-state-service");
	const [row] = await call(aiRouter.listRegions, { mediaId });
	const request = {
		targets: [row],
		extraction: { ccip: true, gemma2: true, pixai: false },
	};
	const before = await db.select({ id: jobs.id }).from(jobs).orderBy(jobs.id);
	expect(await call(aiRouter.queueRegionTags, request)).toEqual({ jobIds: [] });
	expect(await db.select({ id: jobs.id }).from(jobs).orderBy(jobs.id)).toEqual(
		before,
	);
	// Leave the unrelated derivative import from the earlier fixture untouched.
	const process = vi.fn();
	const worker = new JobWorker(repositories.job, process, async () => {}, {
		...mediaTasks,
		hasDue: async () => false,
	});
	worker.start();
	try {
		await vi.waitFor(
			async () => {
				const page = await listProcessing({
					regions: true,
					mediaId,
					offset: 0,
					status: "ready",
				});
				expect(page.items.map((item) => item.kind).sort()).toEqual([
					"ccip",
					"gemma2",
				]);
			},
			{ timeout: 6000 },
		);
		expect(process).not.toHaveBeenCalled();
	} finally {
		worker.stop();
	}
}, 10000);

const backupLaw = "region-metadata-without-original";
oracleProperty({
	id: backupLaw,
	law: {
		statement:
			"A missing original preserves region metadata and clears only its digest.",
		authority: "#617",
		limits: "Local PGlite, NDJSON and metadata-only TAR exports.",
	},
	owns: ["packages/backend/src/services/region-backup.ts"],
	histories: {
		arbitrary: fc.constantFrom("ndjson" as const, "tar" as const),
		runs: 2,
		fixedSeeds: [617],
		fixed: [
			{ name: "plain", history: "ndjson" as const },
			{ name: "archive", history: "tar" as const },
		],
	},
	model: () => [null],
	driver: async (mode, observe) => {
		const { BackupService } =
			await import("@solid-imager/backend/services/backup-service");
		const { mediaDumpItemSchema } = await import("@solid-imager/core/media");
		const read = (dump: string) =>
			dump
				.trim()
				.split("\n")
				.map((line) => mediaDumpItemSchema.assert(JSON.parse(line)))
				.find((item) => item.id === mediaId)?.regions;
		await call(aiRouter.detectAndCropCharacters, { mediaId });
		const before = read(
			await new Response(await BackupService.createDump(mediaSourceId)).text(),
		);
		expect(before?.[0].originalDigest).toMatch(/^[a-f0-9]{64}$/);
		const file = join(root, "sample.png");
		await rename(file, file + ".offline");
		try {
			const stream = await BackupService.createDump(mediaSourceId, mode, {
				includeImages: false,
			});
			let dump = "";
			if (mode === "tar") {
				const { extract } = await import("tar-stream");
				const { pipeline } = await import("node:stream/promises");
				const { text } = await import("node:stream/consumers");
				const archive = extract();
				archive.on("entry", (header, entry, next) => {
					void text(entry).then((value) => {
						if (header.name === "dump.ndjson") dump = value;
						next();
					}, next);
				});
				await pipeline(stream, archive);
			} else dump = await new Response(stream).text();
			const regions = read(dump);
			expect(regions).toEqual(
				before?.map((row) => ({ ...row, originalDigest: null })),
			);
			observe("digest", regions?.[0].originalDigest);
		} finally {
			await rename(file + ".offline", file);
		}
	},
	check: (mode, trace, model) =>
		differs(
			mode,
			backupLaw,
			trace.map((t) => t.value),
			model,
		) ?? pass,
	calibrations: [
		{
			name: "trust missing original",
			law: backupLaw,
			history: { fixed: "plain" },
			corrupt: (trace) => trace.map((t) => ({ ...t, value: "old" })),
		},
	],
});

it("replays NDJSON without duplicate crops and quarantines replaced originals", async () => {
	await call(aiRouter.detectAndCropCharacters, { mediaId });
	const { BackupService } =
		await import("@solid-imager/backend/services/backup-service");
	const { mediaDumpItemSchema } = await import("@solid-imager/core/media");
	const { mediaRegions, authors, regionLinks } =
		await import("@solid-imager/db/schema");

	const [first] = await call(aiRouter.listRegions, { mediaId });
	const [edited] = await call(aiRouter.changeRegion, {
		...first,
		action: "state",
		state: "excluded",
	});
	// Simulate a legacy region link that must survive backup but stay out of the editor.
	const [author] = await db
		.insert(authors)
		.values({ name: "legacy artist" })
		.returning();
	await db
		.insert(regionLinks)
		.values({ regionId: edited.id, authorId: author.id });
	const { regionChangeSchema, regionSearchSchema, regionKindSchema } =
		await import("@solid-imager/core/tagging");
	expect(regionKindSchema("author") instanceof type.errors).toBe(true);
	expect(
		regionChangeSchema({
			...edited,
			action: "link",
			kind: "author",
			targetId: author.id,
			remove: false,
		}) instanceof type.errors,
	).toBe(true);
	expect(
		regionSearchSchema({
			targets: [{ kind: "author", id: author.id }],
			sameRegion: true,
			offset: 0,
			favorite: false,
			rating: 0,
		}) instanceof type.errors,
	).toBe(true);
	const dump = await new Response(
		await BackupService.createDump(mediaSourceId),
	).text();
	const item = dump
		.trim()
		.split("\n")
		.map((line) => mediaDumpItemSchema.assert(JSON.parse(line)))
		.find((v) => v.id === mediaId);
	expect(item?.regions?.[0].state).toBe("excluded");
	expect(dump).not.toContain("imageBase64");
	if (!item?.regions?.length) throw new Error("Missing archived region");
	const { tags, tagNameRedirects } = await import("@solid-imager/db/schema");
	const [target] = await db
		.insert(tags)
		.values({ name: "canonical-617" })
		.returning();
	await db
		.insert(tagNameRedirects)
		.values({ name: "renamed-617", tagId: target.id });
	for (const name of ["renamed-617", "canonical-617"]) {
		item.regions[0].links.push({
			kind: "tag",
			name,
			id: crypto.randomUUID(),
			origin: name === target.name ? "ai" : "manual",
			confidence: null,
		});
	}
	let restoredId: string | undefined;
	await db.delete(mediaRegions).where(eq(mediaRegions.mediaId, mediaId));
	for (let i = 0; i < 2; i++) {
		await BackupService.restoreSource(mediaSourceId, [item]);
		await call(aiRouter.detectAndCropCharacters, { mediaId });
		const rows = await call(aiRouter.listRegions, { mediaId });
		expect(rows).toHaveLength(1);
		expect(rows[0].links.some((link) => link.id === author.id)).toBe(false);
		expect(
			await db
				.select()
				.from(regionLinks)
				.where(eq(regionLinks.authorId, author.id)),
		).toMatchObject([{ regionId: rows[0].id }]);
		restoredId ??= rows[0].id;
		expect(rows[0].id).toBe(restoredId);
		expect(
			rows[0].links
				.filter((link) => link.id === target.id)
				.map((link) => link.origin),
		).toEqual(["manual"]);
		expect(
			await db.select().from(tags).where(eq(tags.name, "renamed-617")),
		).toHaveLength(0);
		expect(rows[0]).toMatchObject({
			box: edited.box,
			state: "excluded",
			stale: false,
		});
	}
	await sharp({
		create: { width: 80, height: 60, channels: 3, background: "black" },
	})
		.png()
		.toFile(join(root, "sample.png"));
	await BackupService.restoreSource(mediaSourceId, [item]);
	const rows = await call(aiRouter.listRegions, { mediaId });
	expect(rows.map((row) => [row.id, row.stale])).toEqual([[restoredId, true]]);
	await expect(
		call(aiRouter.renderRegion, { ...rows[0], transparent: false }),
	).rejects.toThrow();
	// Once the original returns, detection can run before the archived region is replayed.
	await sharp({
		create: { width: 80, height: 60, channels: 3, background: "white" },
	})
		.png()
		.toFile(join(root, "sample.png"));
	await call(aiRouter.detectAndCropCharacters, { mediaId });
	expect(await call(aiRouter.listRegions, { mediaId })).toHaveLength(2);
	await BackupService.restoreSource(mediaSourceId, [item]);
	await call(aiRouter.detectAndCropCharacters, { mediaId });
	expect(await call(aiRouter.listRegions, { mediaId })).toMatchObject([
		{ id: restoredId, state: "excluded", stale: false },
	]);
});

it("segments only the selected pixels on the peer for preview and saving", async () => {
	const rows = await call(aiRouter.changeRegion, {
		action: "add",
		mediaId,
		reason: "segment",
		box: { x: 0.25, y: 0.5, width: 0.5, height: 0.5 },
	});
	const manual = rows.find((row) => row.manualReason === "segment");
	if (!manual) throw new Error("Missing manual region");
	const input = { ...manual, transparent: true };
	const { nativeInferenceProcess } =
		await import("@solid-imager/backend/ai/native-inference-process");
	const png = await sharp({
		create: { width: 40, height: 30, channels: 4, background: "transparent" },
	})
		.png()
		.toBuffer();
	const spy = vi
		.spyOn(nativeInferenceProcess, "call")
		.mockResolvedValue(png.toString("base64"));
	remote.mockClear();
	try {
		await call(aiRouter.renderRegion, { ...input, transparent: false });
		expect(segment).not.toHaveBeenCalled();
		const preview = await call(aiRouter.renderRegion, input);
		expect(preview).toMatchObject({
			format: "png",
			imageBase64: png.toString("base64"),
			bbox: { x1: 20, y1: 30, x2: 60, y2: 60 },
		});
		const saved = await call(aiRouter.materializeRegion, input);
		const [child] = await db
			.select()
			.from(medias)
			.where(eq(medias.id, saved.mediaId));
		expect(
			Buffer.from(await Bun.file(join(root, child.filePath)).arrayBuffer()),
		).toEqual(png);
		expect(remote).not.toHaveBeenCalled();
		expect(segment).toHaveBeenCalledTimes(2);
		for (const [{ file }] of segment.mock.calls) {
			expect(file.name).toBe("region.png");
			expect(await sharp(await file.arrayBuffer()).metadata()).toMatchObject({
				width: 40,
				height: 30,
				format: "png",
			});
		}
		expect(spy).toHaveBeenCalledTimes(2);
		for (const [method, imagePath] of spy.mock.calls) {
			expect(method).toBe("segmentPngBase64");
			expect(imagePath).toMatch(/\.png$/);
		}
		segment.mockRejectedValueOnce(new Error("unavailable"));
		await expect(call(aiRouter.renderRegion, input)).rejects.toThrow();
		expect(spy).toHaveBeenCalledTimes(2);
	} finally {
		spy.mockRestore();
	}
});
