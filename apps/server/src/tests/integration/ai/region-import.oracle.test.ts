import { retireTestJobs } from "@solid-imager/db/testing";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "@orpc/server";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { activeRuns as jobs } from "@solid-imager/db";
import {
	medias,
	mediaSources,
	mediaRelationsTable,
} from "@solid-imager/db/schema";
import { eq } from "drizzle-orm";
import * as fc from "fast-check";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { initServices } from "~/infrastructure/bootstrap";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";
import { db } from "@solid-imager/backend/db";
import { services } from "@solid-imager/backend/service-registry";
import { getThumbnailPath } from "@solid-imager/backend/jobs/thumbnails";
import { mediaTasks } from "@solid-imager/backend/jobs/media-tasks";
import {
	JobRepository,
	MediaProcessingRepository as states,
} from "@solid-imager/backend/db/repositories";

const mediaSourceId = crypto.randomUUID();
const mediaId = crypto.randomUUID();
let root: string;
beforeAll(async () => {
	await retireTestJobs(db);
	initServices();
	root = await mkdtemp(join(tmpdir(), "region-import-"));
	const service = services.getConfigService();
	const config = service.getConfig();
	vi.spyOn(service, "getConfig").mockReturnValue({
		...config,
		jobs: { ...config.jobs },
		storage: { ...config.storage, thumbnailDir: join(root, "thumbnails") },
	});
	await sharp({
		create: { width: 80, height: 60, channels: 3, background: "white" },
	})
		.png()
		.toFile(join(root, "original.png"));
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		name: "test",
		type: "local",
		connectionInfo: { path: root },
	});
	await db.insert(medias).values({
		id: mediaId,
		mediaSourceId,
		filePath: "original.png",
		fileName: "original.png",
		mediaType: "image",
		width: 80,
		height: 60,
	});
	await call(aiRouter.changeRegion, {
		mediaId,
		action: "add",
		reason: "test",
		box: { x: 0, y: 0, width: 0.5, height: 1 },
	});
});
afterAll(async () => {
	vi.restoreAllMocks();
	if (root) await rm(root, { recursive: true, force: true });
});
const law = "derivative-import-settings";
const types = ["tagging", "ccip", "extract_embedding_vector"];
oracleProperty({
	id: law,
	law: {
		statement:
			"A saved crop enters normal media processing, produces both thumbnails and queues only enabled inference for the child.",
		authority: "Region materialization",
		limits:
			"PGlite and local images. Follow-up inference is queued but not executed.",
	},
	owns: ["packages/backend/src/services/region-source.ts#materialize"],
	histories: {
		arbitrary: fc.integer({ min: 0, max: 7 }),
		runs: 2,
		fixedSeeds: [617],
		fixed: Array.from({ length: 8 }, (_, history) => ({
			name: "settings-" + history,
			history,
		})),
	},
	model: (mask) =>
		types.filter((_, index) => Boolean(mask & (1 << index))).sort(),
	driver: async (mask, observe) => {
		await db.delete(jobs).where(eq(jobs.mediaSourceId, mediaSourceId));
		const config = services.getConfigService().getConfig();
		Object.assign(config.jobs, {
			enableAutoTagging: Boolean(mask & 1),
			enableAutoCcipExtraction: Boolean(mask & 2),
			enableAutoEmbeddingExtraction: Boolean(mask & 4),
		});
		const [region] = await call(aiRouter.listRegions, { mediaId });
		const { mediaId: child } = await call(aiRouter.materializeRegion, {
			...region,
			transparent: false,
		});
		expect(
			await db
				.select()
				.from(mediaRelationsTable)
				.where(eq(mediaRelationsTable.childMediaId, child)),
		).toMatchObject([{ parentMediaId: mediaId, relationType: "derivative" }]);
		for (const kind of ["metadata", "thumbnail"] as const) {
			const claim = await mediaTasks.claim([kind]);
			if (!claim) throw new Error("Missing " + kind);
			expect(claim.input.mediaId).toBe(child);
			await mediaTasks.run(claim);
		}
		const rows = await states.list(child);
		expect(
			rows
				.filter((row) => row.status === "ready")
				.map((row) => row.input.task.kind)
				.sort(),
		).toEqual(["metadata", "thumbnail"]);
		for (const size of [256, 512] as const) {
			const metadata = await sharp(
				getThumbnailPath(mediaSourceId, child, size),
			).metadata();
			expect(metadata.format).toBe("webp");
		}
		const pending = await JobRepository.findPending(10);
		for (const work of pending) {
			expect(work.mediaSourceId).toBe(mediaSourceId);
			expect(work.payload).toMatchObject({ mediaId: child });
		}
		expect(await call(aiRouter.listRegions, { mediaId })).toEqual([region]);
		observe(
			"queued",
			[
				...pending.map((work) => work.type),
				...rows
					.filter((row) => row.status === "pending")
					.map((row) => row.input.task.kind),
			].sort(),
		);
	},
	check: (_history, trace, expected) =>
		differs("queued", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "unexpected tagging",
			law,
			history: { fixed: "settings-0" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: ["auto_tagging"] })),
		},
	],
});

const emptyTags = {
	general: {},
	character: {},
	attributes: {},
	ips: [],
	ips_mapping: {},
};
it("completes audio tagging without a write or inference", async () => {
	const audio = crypto.randomUUID();
	await db.insert(medias).values({
		id: audio,
		mediaSourceId,
		filePath: "song.wav",
		fileName: "song.wav",
		mediaType: "audio",
		width: 0,
		height: 0,
	});
	expect(await call(aiRouter.tag, { mediaId: audio, mediaSourceId })).toEqual(
		emptyTags,
	);
	expect(await states.list(audio)).toMatchObject([{ status: "ready" }]);
});

it("returns an empty successful response to a caller joining a running tagger", async () => {
	const { mediaTask } = await import("@solid-imager/backend/jobs/media-tasks");
	await states.request(
		mediaId,
		mediaTask("tagging", services.getConfigService().getConfig()),
	);
	const claim = await states.claim(["tagging"], undefined, mediaId);
	if (!claim) throw new Error("Missing tagging claim");
	const request = vi.spyOn(states, "request");
	try {
		const waiting = call(aiRouter.tag, { mediaId, mediaSourceId });
		await vi.waitFor(() => expect(request).toHaveBeenCalled());
		expect(await states.complete(claim, async () => {})).toBe(true);
		expect(await waiting).toEqual(emptyTags);
	} finally {
		request.mockRestore();
	}
});
