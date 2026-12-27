import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "@orpc/server";
import { defaultAppConfig, type AppConfig } from "@solid-imager/core/config";
import {
	CCIP_EMBEDDING_VERSION,
	CCIP_MODEL,
	EMBEDDING_GEMMA_DIMENSIONS,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	type SimilarityModel,
	type SimilarityScope,
} from "@solid-imager/core/search";
import { regionVectorRevision } from "@solid-imager/db";
import {
	ccipEmbeddings,
	imageEmbeddings,
	mediaRegions,
	mediaSources,
	medias,
	regionImageEmbeddings,
	regionProcessingStates,
} from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { and, eq, inArray } from "drizzle-orm";
import * as fc from "fast-check";
import sharp from "sharp";
import { afterAll, beforeAll, vi } from "vitest";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";
import { mediaRouter } from "@solid-imager/backend/api/routers/media-router";
import { db } from "@solid-imager/backend/db";
import {
	DrizzleSourceRepository,
	MediaRepository,
} from "@solid-imager/backend/db/repositories";
import { vectorInput } from "@solid-imager/backend/jobs/region-vectors";
import { regionSource } from "@solid-imager/backend/services/region-source";
import { readCurrentRegionAnchorVector } from "@solid-imager/backend/services/similar-regions";

const registryState = vi.hoisted(
	(): {
		config: AppConfig | undefined;
		mediaRepository: typeof MediaRepository | undefined;
		sourceRepository: typeof DrizzleSourceRepository | undefined;
	} => ({
		config: undefined,
		mediaRepository: undefined,
		sourceRepository: undefined,
	}),
);

vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getConfigService: () => ({
			getConfig: () => {
				if (!registryState.config) {
					throw new Error("Config not initialized in oracle test");
				}
				return registryState.config;
			},
		}),
		getMediaRepository: () => {
			if (!registryState.mediaRepository) {
				throw new Error("MediaRepository not initialized in oracle test");
			}
			return registryState.mediaRepository;
		},
		getSourceRepository: () => {
			if (!registryState.sourceRepository) {
				throw new Error("SourceRepository not initialized in oracle test");
			}
			return registryState.sourceRepository;
		},
	},
}));

type MediaStatus = "active" | "archived" | "deleted";
type RegionState = "registered" | "candidate" | "excluded";
type AnchorKind = "media" | "region";
type SourceFilter = "all" | "sourceA";

type MutualHistory = {
	anchorKind: AnchorKind;
	model: SimilarityModel;
	scope: SimilarityScope;
	sourceFilter: SourceFilter;
	topK: number;
	limit: number;
	offset: number;
	closerCropFresh: boolean;
	cropOnlyRegisteredReady: boolean;
	cropOnlyCandidateState: RegionState;
	cropOnlyStatus: "active" | "archived";
	crossSourceStatus: "active" | "deleted";
};

type AnchorGuardHistory = {
	model: SimilarityModel;
	state: RegionState;
	ready: boolean;
	geometryFresh: boolean;
	mediaStatus: MediaStatus;
	expectedMediaMatches: boolean;
	configFresh: boolean;
};

type MediaMatchRow = {
	mediaId: string;
	matchedRegionId: string | null;
	matchedKind: "full" | "manual" | "person" | null;
};

type MediaSearchObservation = {
	matches: MediaMatchRow[];
	mediaIds: string[];
	total: number;
};

type SimilarRegionRow = {
	mediaId: string;
	id: string;
	kind: "full" | "manual" | "person";
};

type SimilarRegionsObservation = {
	status: "ready" | "unavailable";
	matches: SimilarRegionRow[];
};

type CandidateSpec = {
	mediaId: string;
	sourceId: string;
	fullRegionId: string | null;
	kind: "full" | "manual";
	regionId: string | null;
	vector: readonly [number, number];
	isMediaActive: (h: MutualHistory) => boolean;
	isCropEligible: (h: MutualHistory) => boolean;
};

const BASE_CROP_WIDTH = 0.4;
const STALE_CROP_WIDTH = 0.25;
const MODIFIED_AT = new Date("2026-08-01T00:00:00.000Z");
const EXTRACTED_AT = new Date("2026-08-01T01:00:00.000Z");
const STALE_CONFIG: AppConfig = {
	...defaultAppConfig,
	ai: {
		...defaultAppConfig.ai,
		baseUrl: "http://changed-oracle-ai.invalid:8080",
	},
};

// Carefully separated 2D vectors so distances never accidentally collide,
// except tieMedia's full vector and registered crop which intentionally share [0.8, 0.6].
const VEC_ANCHOR_FULL = [1, 0] as const;
const VEC_ANCHOR_CROP = [0.6, 0.8] as const;
const VEC_BOTH_FULL = [0.92, 0.39] as const;
const VEC_BOTH_CLOSER_CROP = [0.99, 0.14] as const;
const VEC_BOTH_FARTHER_CROP = [0.2, 0.98] as const;
const VEC_CROP_ONLY_REGISTERED = [0.88, 0.48] as const;
const VEC_CROP_ONLY_CANDIDATE = [0.995, 0.1] as const;
const VEC_TIE = [0.8, 0.6] as const;
const VEC_CROSS_FULL = [0.85, 0.52] as const;
const VEC_CROSS_CROP = [0.5, 0.87] as const;

function expandVector(pair: readonly [number, number]): number[] {
	return Array.from({ length: EMBEDDING_GEMMA_DIMENSIONS }, (_, index) => {
		if (index === 0) return pair[0];
		if (index === 1) return pair[1];
		return 0;
	});
}

function cosineDistance(
	a: readonly [number, number],
	b: readonly [number, number],
): number {
	const a0 = Math.fround(a[0]);
	const a1 = Math.fround(a[1]);
	const b0 = Math.fround(b[0]);
	const b1 = Math.fround(b[1]);
	const dot = a0 * b0 + a1 * b1;
	const normA = Math.sqrt(a0 * a0 + a1 * a1);
	const normB = Math.sqrt(b0 * b0 + b1 * b1);
	return 1 - dot / (normA * normB);
}

const sourceA = crypto.randomUUID();
const sourceB = crypto.randomUUID();
const anchorMediaId = crypto.randomUUID();
const bothMediaId = crypto.randomUUID();
const cropOnlyMediaId = crypto.randomUUID();
const tieMediaId = crypto.randomUUID();
const crossSourceMediaId = crypto.randomUUID();
const allMediaIds = [
	anchorMediaId,
	bothMediaId,
	cropOnlyMediaId,
	tieMediaId,
	crossSourceMediaId,
];

let root = "";
let anchorRegionId = "";
let bothFullRegionId = "";
let bothCloserCropId = "";
let bothFartherCropId = "";
let cropOnlyRegisteredId = "";
let cropOnlyCandidateId = "";
let tieFullRegionId = "";
let tieCropId = "";
let crossSourceFullRegionId = "";
let crossSourceCropId = "";

function buildCandidates(): CandidateSpec[] {
	return [
		{
			mediaId: bothMediaId,
			sourceId: sourceA,
			fullRegionId: bothFullRegionId,
			kind: "full",
			regionId: null,
			vector: VEC_BOTH_FULL,
			isMediaActive: () => true,
			isCropEligible: () => false,
		},
		{
			mediaId: bothMediaId,
			sourceId: sourceA,
			fullRegionId: null,
			kind: "manual",
			regionId: bothCloserCropId,
			vector: VEC_BOTH_CLOSER_CROP,
			isMediaActive: () => true,
			isCropEligible: (h) => h.closerCropFresh,
		},
		{
			mediaId: bothMediaId,
			sourceId: sourceA,
			fullRegionId: null,
			kind: "manual",
			regionId: bothFartherCropId,
			vector: VEC_BOTH_FARTHER_CROP,
			isMediaActive: () => true,
			isCropEligible: () => true,
		},
		{
			mediaId: cropOnlyMediaId,
			sourceId: sourceA,
			fullRegionId: null,
			kind: "manual",
			regionId: cropOnlyRegisteredId,
			vector: VEC_CROP_ONLY_REGISTERED,
			isMediaActive: (h) => h.cropOnlyStatus === "active",
			isCropEligible: (h) => h.cropOnlyRegisteredReady,
		},
		{
			mediaId: cropOnlyMediaId,
			sourceId: sourceA,
			fullRegionId: null,
			kind: "manual",
			regionId: cropOnlyCandidateId,
			vector: VEC_CROP_ONLY_CANDIDATE,
			isMediaActive: (h) => h.cropOnlyStatus === "active",
			isCropEligible: (h) => h.cropOnlyCandidateState === "registered",
		},
		{
			mediaId: tieMediaId,
			sourceId: sourceA,
			fullRegionId: tieFullRegionId,
			kind: "full",
			regionId: null,
			vector: VEC_TIE,
			isMediaActive: () => true,
			isCropEligible: () => false,
		},
		{
			mediaId: tieMediaId,
			sourceId: sourceA,
			fullRegionId: null,
			kind: "manual",
			regionId: tieCropId,
			vector: VEC_TIE,
			isMediaActive: () => true,
			isCropEligible: () => true,
		},
		{
			mediaId: crossSourceMediaId,
			sourceId: sourceB,
			fullRegionId: crossSourceFullRegionId,
			kind: "full",
			regionId: null,
			vector: VEC_CROSS_FULL,
			isMediaActive: (h) => h.crossSourceStatus === "active",
			isCropEligible: () => false,
		},
		{
			mediaId: crossSourceMediaId,
			sourceId: sourceB,
			fullRegionId: null,
			kind: "manual",
			regionId: crossSourceCropId,
			vector: VEC_CROSS_CROP,
			isMediaActive: (h) => h.crossSourceStatus === "active",
			isCropEligible: () => true,
		},
	];
}

function predictMutualSimilarity(history: MutualHistory): {
	mediaSearch: MediaSearchObservation;
	similarRegions: SimilarRegionsObservation | null;
} {
	const anchorVector =
		history.anchorKind === "region" ? VEC_ANCHOR_CROP : VEC_ANCHOR_FULL;
	const bestByMedia = new Map<
		string,
		{
			spec: CandidateSpec;
			distance: number;
		}
	>();

	for (const spec of buildCandidates()) {
		if (history.sourceFilter === "sourceA" && spec.sourceId !== sourceA) {
			continue;
		}
		if (!spec.isMediaActive(history)) {
			continue;
		}
		if (spec.kind === "full" && history.scope === "crop") {
			continue;
		}
		if (spec.kind !== "full") {
			if (history.scope === "media" || !spec.isCropEligible(history)) {
				continue;
			}
		}

		const distance = cosineDistance(anchorVector, spec.vector);
		const existing = bestByMedia.get(spec.mediaId);
		if (!existing) {
			bestByMedia.set(spec.mediaId, { spec, distance });
			continue;
		}
		if (distance < existing.distance) {
			bestByMedia.set(spec.mediaId, { spec, distance });
			continue;
		}
		if (distance === existing.distance) {
			const specIsFull = spec.kind === "full";
			const existingIsFull = existing.spec.kind === "full";
			const specTieId = spec.regionId ?? "";
			const existingTieId = existing.spec.regionId ?? "";
			if (
				(specIsFull && !existingIsFull) ||
				(specIsFull === existingIsFull && specTieId < existingTieId)
			) {
				bestByMedia.set(spec.mediaId, { spec, distance });
			}
		}
	}

	const ranked = [...bestByMedia.values()].sort(
		(a, b) =>
			a.distance - b.distance || a.spec.mediaId.localeCompare(b.spec.mediaId),
	);

	const cappedCount = Math.min(ranked.length, history.topK);
	const page =
		history.offset >= history.topK
			? []
			: ranked.slice(
					history.offset,
					Math.min(history.offset + history.limit, history.topK),
				);
	const matches: MediaMatchRow[] = page.map(({ spec }) => ({
		mediaId: spec.mediaId,
		matchedRegionId: spec.kind === "full" ? null : spec.regionId,
		matchedKind: spec.kind,
	}));
	const mediaSearch: MediaSearchObservation = {
		matches,
		mediaIds: matches.map((row) => row.mediaId),
		total: page.length === 0 ? 0 : cappedCount,
	};

	if (history.anchorKind !== "region") {
		return { mediaSearch, similarRegions: null };
	}

	const regionMatches: SimilarRegionRow[] = ranked
		.slice(0, history.topK)
		.map(({ spec }) => ({
			mediaId: spec.mediaId,
			id:
				spec.kind === "full"
					? history.model === "ccip"
						? (spec.fullRegionId ?? "")
						: spec.mediaId
					: (spec.regionId ?? ""),
			kind: spec.kind,
		}));

	return {
		mediaSearch,
		similarRegions: { status: "ready", matches: regionMatches },
	};
}

async function resetCanonicalFixture(): Promise<void> {
	registryState.config = defaultAppConfig;
	await db
		.update(medias)
		.set({ status: "active" })
		.where(inArray(medias.id, allMediaIds));
	await db
		.update(mediaRegions)
		.set({ state: "registered", width: BASE_CROP_WIDTH })
		.where(
			inArray(mediaRegions.id, [
				anchorRegionId,
				bothCloserCropId,
				bothFartherCropId,
				cropOnlyRegisteredId,
				tieCropId,
				crossSourceCropId,
			]),
		);
	await db
		.update(mediaRegions)
		.set({ state: "candidate", width: BASE_CROP_WIDTH })
		.where(eq(mediaRegions.id, cropOnlyCandidateId));
	await db
		.update(regionProcessingStates)
		.set({ status: "ready" })
		.where(
			inArray(regionProcessingStates.regionId, [
				anchorRegionId,
				bothCloserCropId,
				bothFartherCropId,
				cropOnlyRegisteredId,
				cropOnlyCandidateId,
				tieCropId,
				crossSourceCropId,
			]),
		);
}

beforeAll(async () => {
	registryState.config = defaultAppConfig;
	registryState.mediaRepository = MediaRepository;
	registryState.sourceRepository = DrizzleSourceRepository;

	root = await mkdtemp(join(tmpdir(), "mutual-similarity-oracle-"));
	await db.insert(mediaSources).values([
		{
			id: sourceA,
			name: "Oracle Source A",
			type: "local",
			connectionInfo: { path: root },
		},
		{
			id: sourceB,
			name: "Oracle Source B",
			type: "local",
			connectionInfo: { path: root },
		},
	]);

	const items = [
		{ id: anchorMediaId, sourceId: sourceA, fileName: "anchor.png" },
		{ id: bothMediaId, sourceId: sourceA, fileName: "both.png" },
		{ id: cropOnlyMediaId, sourceId: sourceA, fileName: "crop-only.png" },
		{ id: tieMediaId, sourceId: sourceA, fileName: "tie.png" },
		{ id: crossSourceMediaId, sourceId: sourceB, fileName: "cross.png" },
	];
	for (const item of items) {
		await sharp({
			create: { width: 64, height: 64, channels: 3, background: "white" },
		})
			.png()
			.toFile(join(root, item.fileName));
		await db.insert(medias).values({
			id: item.id,
			mediaSourceId: item.sourceId,
			fileName: item.fileName,
			filePath: item.fileName,
			mediaType: "image",
			width: 64,
			height: 64,
			modifiedAt: MODIFIED_AT,
		});
	}

	const fullItems = [
		{ mediaId: anchorMediaId, vector: VEC_ANCHOR_FULL },
		{ mediaId: bothMediaId, vector: VEC_BOTH_FULL },
		{ mediaId: tieMediaId, vector: VEC_TIE },
		{ mediaId: crossSourceMediaId, vector: VEC_CROSS_FULL },
	];
	const fullRegionRows = await db
		.insert(mediaRegions)
		.values(
			await Promise.all(
				fullItems.map(async (item) => ({
					mediaId: item.mediaId,
					kind: "full" as const,
					sourceModifiedAt: MODIFIED_AT,
					sourceRevision: (await regionSource(item.mediaId)).revision,
				})),
			),
		)
		.returning();

	const fullRegionIdByMedia = new Map(
		fullRegionRows.map((row) => [row.mediaId, row.id]),
	);
	bothFullRegionId = fullRegionIdByMedia.get(bothMediaId) ?? "";
	tieFullRegionId = fullRegionIdByMedia.get(tieMediaId) ?? "";
	crossSourceFullRegionId = fullRegionIdByMedia.get(crossSourceMediaId) ?? "";
	if (!bothFullRegionId || !tieFullRegionId || !crossSourceFullRegionId) {
		throw new Error("Expected full region rows for oracle fixture");
	}

	await db.insert(ccipEmbeddings).values(
		fullItems.map((item) => {
			const regionId = fullRegionIdByMedia.get(item.mediaId);
			if (!regionId) throw new Error(`Missing full region for ${item.mediaId}`);
			return {
				regionId,
				embedding: expandVector(item.vector),
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
				mediaModifiedAt: MODIFIED_AT,
				extractedAt: EXTRACTED_AT,
			};
		}),
	);

	await db.insert(imageEmbeddings).values(
		fullItems.map((item) => ({
			mediaId: item.mediaId,
			embedding: expandVector(item.vector),
			model: EMBEDDING_GEMMA_MODEL,
			version: EMBEDDING_GEMMA_VERSION,
			mediaModifiedAt: MODIFIED_AT,
		})),
	);

	const insertCrop = async (params: {
		mediaId: string;
		state: RegionState;
		x: number;
		label: string;
		vector: readonly [number, number];
	}): Promise<string> => {
		const src = await regionSource(params.mediaId);
		const [region] = await db
			.insert(mediaRegions)
			.values({
				mediaId: params.mediaId,
				kind: "manual",
				state: params.state,
				label: params.label,
				x: params.x,
				y: 0,
				width: BASE_CROP_WIDTH,
				height: 1,
				sourceModifiedAt: src.modifiedAt,
				sourceRevision: src.revision,
			})
			.returning();
		if (!region) throw new Error(`Failed to insert crop ${params.label}`);

		for (const taskKind of ["ccip", "gemma2"] as const) {
			const input = vectorInput(src, region, taskKind);
			const revision = regionVectorRevision(input);
			await db.insert(regionProcessingStates).values({
				input,
				regionId: region.id,
				taskKind,
				status: "ready",
				availableAt: null,
				requestedRevision: revision,
				completedRevision: revision,
			});
		}

		const vector = expandVector(params.vector);
		await db.insert(ccipEmbeddings).values({
			regionId: region.id,
			embedding: vector,
			model: CCIP_MODEL,
			embeddingVersion: CCIP_EMBEDDING_VERSION,
			mediaModifiedAt: src.modifiedAt,
			extractedAt: EXTRACTED_AT,
		});
		await db.insert(regionImageEmbeddings).values({
			regionId: region.id,
			embedding: vector,
			model: EMBEDDING_GEMMA_MODEL,
			version: EMBEDDING_GEMMA_VERSION,
			mediaModifiedAt: src.modifiedAt,
			extractedAt: EXTRACTED_AT,
		});
		return region.id;
	};

	anchorRegionId = await insertCrop({
		mediaId: anchorMediaId,
		state: "registered",
		x: 0,
		label: "Anchor crop",
		vector: VEC_ANCHOR_CROP,
	});
	bothCloserCropId = await insertCrop({
		mediaId: bothMediaId,
		state: "registered",
		x: 0,
		label: "Both closer crop",
		vector: VEC_BOTH_CLOSER_CROP,
	});
	bothFartherCropId = await insertCrop({
		mediaId: bothMediaId,
		state: "registered",
		x: 0.5,
		label: "Both farther crop",
		vector: VEC_BOTH_FARTHER_CROP,
	});
	cropOnlyRegisteredId = await insertCrop({
		mediaId: cropOnlyMediaId,
		state: "registered",
		x: 0,
		label: "Crop only registered",
		vector: VEC_CROP_ONLY_REGISTERED,
	});
	cropOnlyCandidateId = await insertCrop({
		mediaId: cropOnlyMediaId,
		state: "candidate",
		x: 0.5,
		label: "Crop only candidate",
		vector: VEC_CROP_ONLY_CANDIDATE,
	});
	tieCropId = await insertCrop({
		mediaId: tieMediaId,
		state: "registered",
		x: 0,
		label: "Tie crop",
		vector: VEC_TIE,
	});
	crossSourceCropId = await insertCrop({
		mediaId: crossSourceMediaId,
		state: "registered",
		x: 0,
		label: "Cross source crop",
		vector: VEC_CROSS_CROP,
	});
});

afterAll(async () => {
	registryState.config = defaultAppConfig;
	await db.delete(medias).where(inArray(medias.id, allMediaIds));
	await db
		.delete(mediaSources)
		.where(inArray(mediaSources.id, [sourceA, sourceB]));
	if (root) await rm(root, { recursive: true, force: true });
});

type RegionOnlyHistory = Omit<MutualHistory, "anchorKind">;

async function applyMutualFixtureState(
	history: RegionOnlyHistory,
): Promise<void> {
	await db
		.update(mediaRegions)
		.set({
			width: history.closerCropFresh ? BASE_CROP_WIDTH : STALE_CROP_WIDTH,
		})
		.where(eq(mediaRegions.id, bothCloserCropId));
	await db
		.update(regionProcessingStates)
		.set({
			status: history.cropOnlyRegisteredReady ? "ready" : "unverified",
		})
		.where(eq(regionProcessingStates.regionId, cropOnlyRegisteredId));
	await db
		.update(mediaRegions)
		.set({ state: history.cropOnlyCandidateState })
		.where(eq(mediaRegions.id, cropOnlyCandidateId));
	await db
		.update(medias)
		.set({ status: history.cropOnlyStatus })
		.where(eq(medias.id, cropOnlyMediaId));
	await db
		.update(medias)
		.set({ status: history.crossSourceStatus })
		.where(eq(medias.id, crossSourceMediaId));
}

const mutualLawId = "mutual-similarity-full-stack";
oracleProperty<MutualHistory, ReturnType<typeof predictMutualSimilarity>>({
	id: mutualLawId,
	law: {
		statement:
			"Across CCIP and EmbeddingGemma 2, media.searchSimilar (media and region anchors) and ai.similarRegions rank eligible active non-anchor media by cosine distance, honor scope and source filters, exclude candidate/excluded/unverified/stale-geometry crops, deduplicate to one best match per media (preferring full on distance ties), and paginate within topK with matching total.",
		authority: "PR #977",
		limits:
			"PGlite + pgvector with 2 local sources, 5 synthetic media items, and distinct 2D-plane vectors plus one intentional full/crop tie.",
	},
	owns: [
		"packages/backend/src/ai/vector-search.ts",
		"packages/backend/src/ai/postgres-ccip-vector-store.ts",
		"packages/backend/src/ai/postgres-embedding-store.ts",
		"packages/backend/src/services/similar-regions.ts",
		"packages/backend/src/api/routers/media-router.ts",
	],
	histories: {
		arbitrary: fc.record({
			anchorKind: fc.constantFrom<AnchorKind>("media", "region"),
			model: fc.constantFrom<SimilarityModel>("ccip", "embeddinggemma2"),
			scope: fc.constantFrom<SimilarityScope>("all", "media", "crop"),
			sourceFilter: fc.constantFrom<SourceFilter>("all", "sourceA"),
			topK: fc.integer({ min: 1, max: 6 }),
			limit: fc.integer({ min: 1, max: 5 }),
			offset: fc.integer({ min: 0, max: 5 }),
			closerCropFresh: fc.boolean(),
			cropOnlyRegisteredReady: fc.boolean(),
			cropOnlyCandidateState: fc.constantFrom<RegionState>(
				"candidate",
				"excluded",
				"registered",
			),
			cropOnlyStatus: fc.constantFrom<"active" | "archived">(
				"active",
				"archived",
			),
			crossSourceStatus: fc.constantFrom<"active" | "deleted">(
				"active",
				"deleted",
			),
		}),
		runs: 14,
		fixedSeeds: [977],
		fixed: [
			{
				name: "ccip media all tie-break and both",
				history: {
					anchorKind: "media",
					model: "ccip",
					scope: "all",
					sourceFilter: "all",
					topK: 6,
					limit: 5,
					offset: 0,
					closerCropFresh: true,
					cropOnlyRegisteredReady: true,
					cropOnlyCandidateState: "candidate",
					cropOnlyStatus: "active",
					crossSourceStatus: "active",
				},
			},
			{
				name: "gemma region all cross-source",
				history: {
					anchorKind: "region",
					model: "embeddinggemma2",
					scope: "all",
					sourceFilter: "all",
					topK: 6,
					limit: 5,
					offset: 0,
					closerCropFresh: true,
					cropOnlyRegisteredReady: true,
					cropOnlyCandidateState: "excluded",
					cropOnlyStatus: "active",
					crossSourceStatus: "active",
				},
			},
			{
				name: "ccip media scope-media sourceA",
				history: {
					anchorKind: "media",
					model: "ccip",
					scope: "media",
					sourceFilter: "sourceA",
					topK: 6,
					limit: 5,
					offset: 0,
					closerCropFresh: true,
					cropOnlyRegisteredReady: true,
					cropOnlyCandidateState: "registered",
					cropOnlyStatus: "active",
					crossSourceStatus: "active",
				},
			},
			{
				name: "gemma region crop stale geometry fallback",
				history: {
					anchorKind: "region",
					model: "embeddinggemma2",
					scope: "all",
					sourceFilter: "sourceA",
					topK: 6,
					limit: 5,
					offset: 0,
					closerCropFresh: false,
					cropOnlyRegisteredReady: false,
					cropOnlyCandidateState: "candidate",
					cropOnlyStatus: "active",
					crossSourceStatus: "active",
				},
			},
			{
				name: "ccip media offset past end",
				history: {
					anchorKind: "media",
					model: "ccip",
					scope: "all",
					sourceFilter: "sourceA",
					topK: 3,
					limit: 2,
					offset: 3,
					closerCropFresh: true,
					cropOnlyRegisteredReady: true,
					cropOnlyCandidateState: "candidate",
					cropOnlyStatus: "active",
					crossSourceStatus: "active",
				},
			},
			{
				name: "ccip media stale closer crop falls back to full",
				history: {
					anchorKind: "media",
					model: "ccip",
					scope: "all",
					sourceFilter: "all",
					topK: 6,
					limit: 5,
					offset: 0,
					closerCropFresh: false,
					cropOnlyRegisteredReady: true,
					cropOnlyCandidateState: "candidate",
					cropOnlyStatus: "active",
					crossSourceStatus: "active",
				},
			},
		],
	},
	model: predictMutualSimilarity,
	driver: async (history, observe) => {
		try {
			await applyMutualFixtureState(history);

			const mediaResponse = await call(mediaRouter.searchSimilar, {
				model: history.model,
				scope: history.scope,
				anchorMediaId,
				...(history.anchorKind === "region" ? { anchorRegionId } : {}),
				...(history.sourceFilter === "sourceA"
					? { mediaSourceId: sourceA }
					: {}),
				topK: history.topK,
				limit: history.limit,
				offset: history.offset,
			});

			const mediaObservation: MediaSearchObservation = {
				matches: mediaResponse.scores.map((score) => ({
					mediaId: score.mediaId,
					matchedRegionId: score.matchedRegionId ?? null,
					matchedKind: score.matchedKind ?? null,
				})),
				mediaIds: mediaResponse.media.map((item) => item.id),
				total: mediaResponse.total,
			};
			observe("mediaSearch", mediaObservation);

			if (history.anchorKind === "region") {
				const regionResponse = await call(aiRouter.similarRegions, {
					mediaId: anchorMediaId,
					id: anchorRegionId,
					revision: 1,
					topK: history.topK,
					model: history.model,
					scope: history.scope,
					allSources: history.sourceFilter === "all",
				});
				const regionObservation: SimilarRegionsObservation = {
					status: regionResponse.status,
					matches: regionResponse.matches.map((match) => ({
						mediaId: match.mediaId,
						id: match.id,
						kind: match.kind,
					})),
				};
				observe("similarRegions", regionObservation);
			}
		} finally {
			await resetCanonicalFixture();
		}
	},
	check: (history, trace, expected) => {
		const mediaDiff = differs("mediaSearch", mutualLawId, trace[0], {
			checkpoint: "mediaSearch",
			value: expected.mediaSearch,
		});
		if (mediaDiff) return mediaDiff;
		if (history.anchorKind === "region") {
			return (
				differs("similarRegions", mutualLawId, trace[1], {
					checkpoint: "similarRegions",
					value: expected.similarRegions,
				}) ?? pass
			);
		}
		return pass;
	},
	calibrations: [
		{
			name: "drop full tie-break preference on equal distance",
			law: mutualLawId,
			history: { fixed: "ccip media all tie-break and both" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: {
							...value,
							matches: value.matches.map((row) =>
								row.mediaId === tieMediaId
									? {
											...row,
											matchedRegionId: tieCropId,
											matchedKind: "manual" as const,
										}
									: row,
							),
						},
					};
				}),
		},
		{
			name: "leak candidate crop into results",
			law: mutualLawId,
			history: { fixed: "ccip media all tie-break and both" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: {
							...value,
							matches: [
								{
									mediaId: cropOnlyMediaId,
									matchedRegionId: cropOnlyCandidateId,
									matchedKind: "manual" as const,
								},
								...value.matches,
							],
							mediaIds: [cropOnlyMediaId, ...value.mediaIds],
						},
					};
				}),
		},
		{
			name: "ignore source filter and leak sourceB media",
			law: mutualLawId,
			history: { fixed: "ccip media scope-media sourceA" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: {
							...value,
							matches: [
								...value.matches,
								{
									mediaId: crossSourceMediaId,
									matchedRegionId: null,
									matchedKind: "full" as const,
								},
							],
							mediaIds: [...value.mediaIds, crossSourceMediaId],
							total: value.total + 1,
						},
					};
				}),
		},
		{
			name: "return stale crop instead of falling back to full",
			law: mutualLawId,
			history: { fixed: "ccip media stale closer crop falls back to full" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: {
							...value,
							matches: value.matches.map((row) =>
								row.mediaId === bothMediaId
									? {
											...row,
											matchedRegionId: bothCloserCropId,
											matchedKind: "manual" as const,
										}
									: row,
							),
						},
					};
				}),
		},
		{
			name: "drop full tie-break preference in similarRegions",
			law: mutualLawId,
			history: { fixed: "gemma region all cross-source" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "similarRegions") return entry;
					const value = entry.value as SimilarRegionsObservation;
					return {
						...entry,
						value: {
							...value,
							matches: value.matches.map((row) =>
								row.mediaId === tieMediaId
									? { ...row, id: tieCropId, kind: "manual" as const }
									: row,
							),
						},
					};
				}),
		},
		{
			name: "report non-zero total when offset exceeds topK",
			law: mutualLawId,
			history: { fixed: "ccip media offset past end" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: { ...value, total: 3 },
					};
				}),
		},
	],
});

const regionOnlyLawId = "region-only-anchor-search-similar";

const regionOnlyFixedBase: Omit<RegionOnlyHistory, "model" | "scope"> = {
	sourceFilter: "all",
	topK: 6,
	limit: 5,
	offset: 0,
	closerCropFresh: true,
	cropOnlyRegisteredReady: true,
	cropOnlyCandidateState: "candidate",
	cropOnlyStatus: "active",
	crossSourceStatus: "active",
};

const ccipRegionOnlyAllHistory: RegionOnlyHistory = {
	...regionOnlyFixedBase,
	model: "ccip",
	scope: "all",
};

oracleProperty<RegionOnlyHistory, MediaSearchObservation>({
	id: regionOnlyLawId,
	law: {
		statement:
			"When media.searchSimilar is called with anchorRegionId only (anchorMediaId omitted/undefined, matching the search toolbar's similar-region:<uuid> token), both CCIP and EmbeddingGemma 2 resolve the anchor region's vector and parent media ID, exclude the anchor media, honor all/media/crop scopes and source filters, and return exact parity with the independent model for mediaIds, (mediaId, matchedRegionId, matchedKind), and total.",
		authority: "PR #977",
		limits:
			"PGlite + pgvector exercising mediaRouter.searchSimilar without anchorMediaId across both models and all three scopes on the shared 5-media canonical fixture.",
	},
	owns: [
		"packages/backend/src/api/routers/media-router.ts",
		"packages/backend/src/services/similar-regions.ts",
		"packages/backend/src/ai/vector-search.ts",
		"packages/backend/src/ai/postgres-ccip-vector-store.ts",
		"packages/backend/src/ai/postgres-embedding-store.ts",
	],
	histories: {
		arbitrary: fc.record({
			model: fc.constantFrom<SimilarityModel>("ccip", "embeddinggemma2"),
			scope: fc.constantFrom<SimilarityScope>("all", "media", "crop"),
			sourceFilter: fc.constantFrom<SourceFilter>("all", "sourceA"),
			topK: fc.integer({ min: 1, max: 6 }),
			limit: fc.integer({ min: 1, max: 5 }),
			offset: fc.integer({ min: 0, max: 5 }),
			closerCropFresh: fc.boolean(),
			cropOnlyRegisteredReady: fc.boolean(),
			cropOnlyCandidateState: fc.constantFrom<RegionState>(
				"candidate",
				"excluded",
				"registered",
			),
			cropOnlyStatus: fc.constantFrom<"active" | "archived">(
				"active",
				"archived",
			),
			crossSourceStatus: fc.constantFrom<"active" | "deleted">(
				"active",
				"deleted",
			),
		}),
		runs: 12,
		fixedSeeds: [979],
		fixed: [
			{
				name: "ccip region-only scope all",
				history: ccipRegionOnlyAllHistory,
			},
			{
				name: "ccip region-only scope media",
				history: { ...regionOnlyFixedBase, model: "ccip", scope: "media" },
			},
			{
				name: "ccip region-only scope crop",
				history: { ...regionOnlyFixedBase, model: "ccip", scope: "crop" },
			},
			{
				name: "gemma region-only scope all",
				history: {
					...regionOnlyFixedBase,
					model: "embeddinggemma2",
					scope: "all",
				},
			},
			{
				name: "gemma region-only scope media",
				history: {
					...regionOnlyFixedBase,
					model: "embeddinggemma2",
					scope: "media",
				},
			},
			{
				name: "gemma region-only scope crop",
				history: {
					...regionOnlyFixedBase,
					model: "embeddinggemma2",
					scope: "crop",
				},
			},
		],
	},
	model: (history) =>
		predictMutualSimilarity({ ...history, anchorKind: "region" }).mediaSearch,
	driver: async (history, observe) => {
		try {
			await applyMutualFixtureState(history);

			// Omit anchorMediaId (matching similar-region:<uuid> where similarityAnchorMediaId is null)
			// so mediaRouter.searchSimilar resolves the anchor vector and parent media ID itself.
			const mediaResponse = await call(mediaRouter.searchSimilar, {
				model: history.model,
				scope: history.scope,
				anchorRegionId,
				...(history.sourceFilter === "sourceA"
					? { mediaSourceId: sourceA }
					: {}),
				topK: history.topK,
				limit: history.limit,
				offset: history.offset,
			});

			const mediaObservation: MediaSearchObservation = {
				matches: mediaResponse.scores.map((score) => ({
					mediaId: score.mediaId,
					matchedRegionId: score.matchedRegionId ?? null,
					matchedKind: score.matchedKind ?? null,
				})),
				mediaIds: mediaResponse.media.map((item) => item.id),
				total: mediaResponse.total,
			};
			observe("mediaSearch", mediaObservation);
		} finally {
			await resetCanonicalFixture();
		}
	},
	check: (_history, trace, expected) =>
		differs("mediaSearch", regionOnlyLawId, trace[0], {
			checkpoint: "mediaSearch",
			value: expected,
		}) ?? pass,
	calibrations: [
		{
			name: "leak anchor media when anchorMediaId is omitted (ccip)",
			law: regionOnlyLawId,
			history: { fixed: "ccip region-only scope all" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: {
							matches: [
								{
									mediaId: anchorMediaId,
									matchedRegionId: anchorRegionId,
									matchedKind: "manual" as const,
								},
								...value.matches,
							],
							mediaIds: [anchorMediaId, ...value.mediaIds],
							total: value.total + 1,
						},
					};
				}),
		},
		{
			name: "substitute media anchor ranking instead of region anchor (ccip)",
			law: regionOnlyLawId,
			history: { fixed: "ccip region-only scope all" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint !== "mediaSearch"
						? entry
						: {
								...entry,
								value: predictMutualSimilarity({
									...ccipRegionOnlyAllHistory,
									anchorKind: "media",
								}).mediaSearch,
							},
				),
		},
		{
			name: "ignore crop scope and leak full match on region-only anchor (gemma)",
			law: regionOnlyLawId,
			history: { fixed: "gemma region-only scope crop" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: {
							...value,
							matches: value.matches.map((row) =>
								row.mediaId === bothMediaId
									? {
											...row,
											matchedRegionId: null,
											matchedKind: "full" as const,
										}
									: row,
							),
						},
					};
				}),
		},
		{
			name: "drop full tie-break preference on region-only anchor (gemma)",
			law: regionOnlyLawId,
			history: { fixed: "gemma region-only scope all" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: {
							...value,
							matches: value.matches.map((row) =>
								row.mediaId === tieMediaId
									? {
											...row,
											matchedRegionId: tieCropId,
											matchedKind: "manual" as const,
										}
									: row,
							),
						},
					};
				}),
		},
		{
			name: "report mismatched total on region-only anchor (ccip)",
			law: regionOnlyLawId,
			history: { fixed: "ccip region-only scope media" },
			corrupt: (trace) =>
				trace.map((entry) => {
					if (entry.checkpoint !== "mediaSearch") return entry;
					const value = entry.value as MediaSearchObservation;
					return {
						...entry,
						value: { ...value, total: value.total + 1 },
					};
				}),
		},
	],
});

const anchorGuardLawId = "region-anchor-freshness-guard";
type AnchorGuardOutcome =
	| { accepted: true; anchorMediaId: string }
	| { accepted: false; anchorMediaId: null };

oracleProperty<AnchorGuardHistory, AnchorGuardOutcome>({
	id: anchorGuardLawId,
	law: {
		statement:
			"readCurrentRegionAnchorVector accepts an anchor region if and only if its state is registered, processing state is ready, geometry matches the recorded input, parent media is active, expectedMediaId matches when provided, and the active AI config profile matches.",
		authority: "PR #977",
		limits:
			"PGlite + pgvector exercising CCIP and EmbeddingGemma 2 anchor validation directly.",
	},
	owns: ["packages/backend/src/services/similar-regions.ts"],
	histories: {
		arbitrary: fc.record({
			model: fc.constantFrom<SimilarityModel>("ccip", "embeddinggemma2"),
			state: fc.constantFrom<RegionState>(
				"registered",
				"candidate",
				"excluded",
			),
			ready: fc.boolean(),
			geometryFresh: fc.boolean(),
			mediaStatus: fc.constantFrom<MediaStatus>(
				"active",
				"archived",
				"deleted",
			),
			expectedMediaMatches: fc.boolean(),
			configFresh: fc.boolean(),
		}),
		runs: 10,
		fixedSeeds: [978],
		fixed: [
			{
				name: "valid ccip anchor",
				history: {
					model: "ccip",
					state: "registered",
					ready: true,
					geometryFresh: true,
					mediaStatus: "active",
					expectedMediaMatches: true,
					configFresh: true,
				},
			},
			{
				name: "candidate anchor rejected",
				history: {
					model: "ccip",
					state: "candidate",
					ready: true,
					geometryFresh: true,
					mediaStatus: "active",
					expectedMediaMatches: true,
					configFresh: true,
				},
			},
			{
				name: "mismatched mediaId rejected",
				history: {
					model: "embeddinggemma2",
					state: "registered",
					ready: true,
					geometryFresh: true,
					mediaStatus: "active",
					expectedMediaMatches: false,
					configFresh: true,
				},
			},
			{
				name: "stale AI config rejected",
				history: {
					model: "embeddinggemma2",
					state: "registered",
					ready: true,
					geometryFresh: true,
					mediaStatus: "active",
					expectedMediaMatches: true,
					configFresh: false,
				},
			},
			{
				name: "archived parent media rejected",
				history: {
					model: "ccip",
					state: "registered",
					ready: true,
					geometryFresh: true,
					mediaStatus: "archived",
					expectedMediaMatches: true,
					configFresh: true,
				},
			},
		],
	},
	model: (history) => {
		const accepted =
			history.state === "registered" &&
			history.ready &&
			history.geometryFresh &&
			history.mediaStatus === "active" &&
			history.expectedMediaMatches &&
			history.configFresh;
		return accepted
			? { accepted: true, anchorMediaId }
			: { accepted: false, anchorMediaId: null };
	},
	driver: async (history, observe) => {
		const taskKind = history.model === "embeddinggemma2" ? "gemma2" : "ccip";
		try {
			registryState.config = history.configFresh
				? defaultAppConfig
				: STALE_CONFIG;
			await db
				.update(medias)
				.set({ status: history.mediaStatus })
				.where(eq(medias.id, anchorMediaId));
			await db
				.update(mediaRegions)
				.set({
					state: history.state,
					width: history.geometryFresh ? BASE_CROP_WIDTH : STALE_CROP_WIDTH,
				})
				.where(eq(mediaRegions.id, anchorRegionId));
			await db
				.update(regionProcessingStates)
				.set({ status: history.ready ? "ready" : "unverified" })
				.where(
					and(
						eq(regionProcessingStates.regionId, anchorRegionId),
						eq(regionProcessingStates.taskKind, taskKind),
					),
				);

			let outcome: AnchorGuardOutcome;
			try {
				const anchor = await readCurrentRegionAnchorVector(
					anchorRegionId,
					history.model,
					history.expectedMediaMatches ? anchorMediaId : cropOnlyMediaId,
				);
				outcome = {
					accepted: true,
					anchorMediaId: anchor.anchorMediaId,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (!message.includes("missing or stale")) {
					throw error;
				}
				outcome = { accepted: false, anchorMediaId: null };
			}
			observe("anchor", outcome);
		} finally {
			await resetCanonicalFixture();
		}
	},
	check: (_history, trace, expected) =>
		differs("anchor", anchorGuardLawId, trace[0], {
			checkpoint: "anchor",
			value: expected,
		}) ?? pass,
	calibrations: [
		{
			name: "accept candidate anchor region",
			law: anchorGuardLawId,
			history: { fixed: "candidate anchor rejected" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { accepted: true, anchorMediaId },
				})),
		},
		{
			name: "accept mismatched expectedMediaId",
			law: anchorGuardLawId,
			history: { fixed: "mismatched mediaId rejected" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { accepted: true, anchorMediaId },
				})),
		},
		{
			name: "accept anchor after AI config change",
			law: anchorGuardLawId,
			history: { fixed: "stale AI config rejected" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { accepted: true, anchorMediaId },
				})),
		},
		{
			name: "accept anchor on archived parent media",
			law: anchorGuardLawId,
			history: { fixed: "archived parent media rejected" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: { accepted: true, anchorMediaId },
				})),
		},
	],
});
