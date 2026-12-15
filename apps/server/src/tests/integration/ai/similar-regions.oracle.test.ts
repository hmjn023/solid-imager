import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "@orpc/server";
import { defaultAppConfig } from "@solid-imager/core/config";
import { regionVectorRevision } from "@solid-imager/db";
import {
	mediaRegions,
	mediaSources,
	medias,
	ccipEmbeddings,
	regionProcessingStates,
} from "@solid-imager/db/schema";
import { eq, inArray } from "drizzle-orm";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import fc from "fast-check";
import sharp from "sharp";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { db } from "~/infrastructure/db";
import { aiRouter } from "~/infrastructure/api/routers/ai-router";
import { vectorInput } from "~/infrastructure/jobs/region-vectors";
import { regionSource } from "~/infrastructure/services/region-source";

vi.mock("~/infrastructure/service-registry", () => ({
	services: { getConfigService: () => ({ getConfig: () => defaultAppConfig }) },
}));
const sourceId = crypto.randomUUID();
const other = crypto.randomUUID();
const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
const regions = Array.from({ length: 6 }, () => crypto.randomUUID());
const anchor = { mediaId: ids[0], id: regions[0], revision: 1, topK: 2 };
let root: string;
beforeAll(async () => {
	vi.stubEnv("EXPERIMENTAL_REGION_SEARCH", "1");
	root = await mkdtemp(join(tmpdir(), "similar-regions-"));
	for (const id of [sourceId, other])
		await db
			.insert(mediaSources)
			.values({ id, name: id, type: "local", connectionInfo: { path: root } });
	for (const [i, id] of ids.entries()) {
		const filePath = id + ".png";
		await sharp({
			create: { width: 80, height: 60, channels: 3, background: "white" },
		})
			.png()
			.toFile(join(root, filePath));
		await db.insert(medias).values({
			id,
			mediaSourceId: i === 3 ? other : sourceId,
			fileName: filePath,
			filePath,
			mediaType: "image",
			width: 80,
			height: 60,
			modifiedAt: new Date(0),
		});
	}
	for (const [i, parent] of [0, 1, 1, 2, 3, 0].entries()) {
		const mediaId = ids[parent];
		const source = await regionSource(mediaId);
		const [region] = await db
			.insert(mediaRegions)
			.values({
				id: regions[i],
				mediaId,
				kind: "manual",
				state: "registered",
				x: i === 2 ? 0.5 : 0,
				y: 0,
				width: 0.5,
				height: 1,
				sourceModifiedAt: source.modifiedAt,
				sourceRevision: source.revision,
			})
			.returning();
		const input = vectorInput(source, region, "ccip");
		const revision = regionVectorRevision(input);
		await db.insert(regionProcessingStates).values({
			input,
			regionId: region.id,
			taskKind: "ccip",
			status: "ready",
			availableAt: null,
			requestedRevision: revision,
			completedRevision: revision,
		});
		await db.insert(ccipEmbeddings).values({
			regionId: region.id,
			model: input.model,
			embeddingVersion: input.embeddingVersion,
			mediaModifiedAt: source.modifiedAt,
			extractedAt: new Date(),
			embedding: Array.from({ length: 768 }, (_, j) =>
				j === 0 ? 1 : j === 1 ? i : 0,
			),
		});
	}
});
afterAll(async () => {
	vi.unstubAllEnvs();
	if (root) await rm(root, { recursive: true, force: true });
});
const law = "region-similarity-live-candidates";
oracleProperty({
	id: law,
	law: {
		statement:
			"Use pgvector cosine order for ready registered crops in the anchor source and return one best match per other parent.",
		authority: "#618",
		limits: "PGlite, real files and router with synthetic vectors.",
	},
	owns: ["src/infrastructure/services/similar-regions.ts"],
	histories: {
		arbitrary: fc.record({
			active: fc.tuple(fc.boolean(), fc.boolean(), fc.boolean()),
			topK: fc.integer({ min: 1, max: 3 }),
		}),
		runs: 10,
		fixedSeeds: [618],
		fixed: [
			{
				name: "cosine order",
				history: { active: [true, true, true], topK: 2 },
			},
		],
	},
	model: ({ active, topK }) =>
		[
			active[0] ? regions[1] : active[1] ? regions[2] : null,
			active[2] ? regions[3] : null,
		]
			.filter(Boolean)
			.slice(0, topK),
	driver: async ({ active, topK }, observe) => {
		for (const [i, ready] of active.entries())
			await db
				.update(regionProcessingStates)
				.set({ status: ready ? "ready" : "unverified" })
				.where(eq(regionProcessingStates.regionId, regions[i + 1]));
		const result = await call(aiRouter.similarRegions, { ...anchor, topK });
		observe(
			"matches",
			result.matches.map((row) => row.id),
		);
	},
	check: (_history, trace, expected) =>
		differs("matches", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "reverse parent order",
			law,
			history: { fixed: "cosine order" },
			corrupt: (t) => t.map((e) => ({ ...e, value: [regions[3], regions[1]] })),
		},
	],
});
it("fails closed without the flag, rejects stale references and reports cosine distance", async () => {
	vi.stubEnv("EXPERIMENTAL_REGION_SEARCH", "0");
	expect((await call(aiRouter.similarRegions, anchor)).status).toBe("disabled");
	vi.stubEnv("EXPERIMENTAL_REGION_SEARCH", "1");
	expect(
		(await call(aiRouter.similarRegions, { ...anchor, revision: 2 })).status,
	).toBe("unavailable");
	await db.update(regionProcessingStates).set({ status: "ready" });
	const result = await call(aiRouter.similarRegions, anchor);
	expect(result.matches.map((row) => row.id)).toEqual([regions[1], regions[3]]);
	expect(result.matches[0].cosineDistance).toBeCloseTo(1 - 1 / Math.sqrt(2));
	expect(result.policy?.metric).toBe("cosine");
	expect(result.policy?.version).toBe("crop-ccip-v1");
});

it("continues past a full first page from one parent", async () => {
	const source = await regionSource(ids[1]);
	const extra = await db
		.insert(mediaRegions)
		.values(
			Array.from({ length: 192 }, (_, i) => ({
				mediaId: ids[1],
				kind: "manual" as const,
				state: "registered" as const,
				x: i / 512,
				y: 0,
				width: 0.5,
				height: 1,
				sourceModifiedAt: source.modifiedAt,
				sourceRevision: source.revision,
			})),
		)
		.returning();
	try {
		const inputs = extra.map((row) => vectorInput(source, row, "ccip"));
		await db.insert(regionProcessingStates).values(
			inputs.map((input) => {
				const revision = regionVectorRevision(input);
				return {
					input,
					regionId: input.regionId,
					taskKind: "ccip",
					status: "ready",
					availableAt: null,
					requestedRevision: revision,
					completedRevision: revision,
				};
			}),
		);
		const embedding = Array.from({ length: 768 }, (_, i) => Number(i === 0));
		await db.insert(ccipEmbeddings).values(
			inputs.map((input) => ({
				regionId: input.regionId,
				model: input.model,
				embeddingVersion: input.embeddingVersion,
				mediaModifiedAt: source.modifiedAt,
				extractedAt: new Date(),
				embedding,
			})),
		);
		await db
			.update(regionProcessingStates)
			.set({ status: "ready" })
			.where(eq(regionProcessingStates.regionId, regions[3]));
		const result = await call(aiRouter.similarRegions, anchor);
		expect(result.matches.map((row) => row.mediaId)).toEqual([ids[1], ids[2]]);
		expect(result.matches[0].id).toBe(extra.map((row) => row.id).sort()[0]);
	} finally {
		await db.delete(mediaRegions).where(
			inArray(
				mediaRegions.id,
				extra.map((row) => row.id),
			),
		);
	}
});

it("skips mismatched geometry, source and model versions without masking valid siblings", async () => {
	await db.update(regionProcessingStates).set({ status: "ready" });
	await db
		.update(mediaRegions)
		.set({ width: 0.25 })
		.where(eq(mediaRegions.id, regions[1]));
	await db
		.update(ccipEmbeddings)
		.set({ embeddingVersion: 999 })
		.where(eq(ccipEmbeddings.regionId, regions[3]));
	const result = await call(aiRouter.similarRegions, anchor);
	expect(result.matches.map((row) => row.id)).toEqual([regions[2]]);
	await db
		.update(medias)
		.set({ modifiedAt: new Date(1000) })
		.where(eq(medias.id, ids[1]));
	expect((await call(aiRouter.similarRegions, anchor)).matches).toEqual([]);
	await db
		.update(ccipEmbeddings)
		.set({ model: "obsolete" })
		.where(eq(ccipEmbeddings.regionId, anchor.id));
	expect((await call(aiRouter.similarRegions, anchor)).status).toBe(
		"unavailable",
	);
});
