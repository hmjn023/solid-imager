import type { Media, MediaReader } from "@solid-imager/core/media";
import {
	CCIP_EMBEDDING_VERSION,
	CCIP_MODEL,
	EMBEDDING_GEMMA_DIMENSIONS,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	type SimilarityScope,
} from "@solid-imager/core/search";
import type { MediaSource, SourceRepository } from "@solid-imager/core/sources";
import type { SimilarMediaScore } from "@solid-imager/core/tagging";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import type {
	CcipVectorCandidate,
	CcipVectorRecord,
	ICcipVectorStore,
} from "../ports/ccip-vector-store";
import type {
	IEmbeddingEncoder,
	IEmbeddingStore,
	ImageEmbedding,
} from "../ports/embedding-store";
import type { ITaggingService } from "../ports/tagging-service";
import { CcipVectorService } from "../services/ccip-vector-service";
import { EmbeddingSearchService } from "../services/embedding-search-service";

const sourceAId = "11111111-1111-4111-8111-111111111111";
const sourceBId = "22222222-2222-4222-8222-222222222222";
const anchorId = "33333333-3333-4333-8333-333333333333";
const modifiedAt = new Date("2026-01-02T00:00:00.000Z");
const staleExtractedAt = new Date("2026-01-01T00:00:00.000Z");
const freshExtractedAt = new Date("2026-01-02T00:00:00.000Z");

const scopes: readonly (SimilarityScope | undefined)[] = [
	undefined,
	"all",
	"media",
	"crop",
];
const sourceFilters: readonly (string | undefined)[] = [
	undefined,
	sourceAId,
	sourceBId,
];
const matchedKinds: readonly ("full" | "manual" | "person")[] = [
	"full",
	"manual",
	"person",
];
const ccipAnchorStates = [
	"missing-media",
	"missing-vector",
	"stale-time",
	"wrong-model",
	"wrong-version",
	"wrong-source",
	"ready-equal",
	"ready-newer",
] as const;

type CcipAnchorState = (typeof ccipAnchorStates)[number];

type CandidateSpec = {
	distanceMilli: number;
	regionKind: "omitted" | "null" | "id";
	matchedKind: "full" | "manual" | "person" | undefined;
	presentInRepo: boolean;
};

type CcipHistory = {
	mode: "byMedia" | "byVector";
	anchorState: CcipAnchorState;
	topK: number;
	limit: number;
	offset: number;
	mediaSourceId: string | undefined;
	scope: SimilarityScope | undefined;
	candidates: CandidateSpec[];
	extraTotal: number;
	reverseRepoOrder: boolean;
};

type EmbeddingHistory = {
	mode: "byMedia" | "byVector" | "byText";
	anchorMissing: boolean;
	anchorCached: boolean;
	topK: number;
	limit: number;
	offset: number;
	mediaSourceId: string | undefined;
	scope: SimilarityScope | undefined;
	text: string;
	candidates: CandidateSpec[];
	extraTotal: number;
	reverseRepoOrder: boolean;
};

type SearchStoreCall = {
	vectorTag: number;
	vectorLength: number;
	limit: number;
	offset: number;
	mediaSourceId: string | undefined;
	hasScopeKey: boolean;
	scope: SimilarityScope | undefined;
	excludeOrAnchorId: string | undefined;
};

type CcipSnapshot =
	| {
			outcome: "rejected";
			error: string;
			storeGetCalls: number;
			storeSearchCalls: number;
			findByIdsCalls: number;
	  }
	| {
			outcome: "ok";
			mediaIds: string[];
			scores: SimilarMediaScore[];
			total: number;
			storeGetCalls: number;
			storeSearchCall: SearchStoreCall | null;
			findByIdsCalls: number;
	  };

type EmbeddingSnapshot =
	| {
			outcome: "rejected";
			error: string;
			encodeImageCalls: number;
			encodeTextCalls: number;
			upsertCalls: number;
			storeSearchCalls: number;
			findByIdsCalls: number;
	  }
	| {
			outcome: "ok";
			mediaIds: string[];
			scores: SimilarMediaScore[];
			total: number;
			encodeImageCalls: number;
			encodeTextCalls: number;
			upsertCalls: number;
			encodedText: string | null;
			storeSearchCall: SearchStoreCall | null;
			findByIdsCalls: number;
	  };

function candidateId(index: number): string {
	return `44444444-4444-4444-8444-${String(index + 1).padStart(12, "0")}`;
}

function regionId(index: number): string {
	return `55555555-5555-4555-8555-${String(index + 1).padStart(12, "0")}`;
}

function makeMedia(id: string, mediaSourceId: string): Media {
	return {
		id,
		mediaSourceId,
		filePath: `${id}.png`,
		fileName: `${id}.png`,
		mediaType: "image",
		width: 512,
		height: 512,
		fileSize: 1024,
		description: null,
		createdAt: modifiedAt,
		modifiedAt,
		indexedAt: modifiedAt,
		status: "active",
	};
}

function makeLocalSource(id: string): MediaSource {
	return {
		id,
		name: id,
		type: "local",
		description: null,
		connectionInfo: { path: `/tmp/${id}` },
		createdAt: modifiedAt,
		updatedAt: modifiedAt,
	};
}

function makeEmbeddingVector(marker: number): number[] {
	const vector = Array.from({ length: EMBEDDING_GEMMA_DIMENSIONS }, () => 0);
	vector[0] = marker;
	return vector;
}

function materializeCandidates(specs: readonly CandidateSpec[]): {
	candidates: CcipVectorCandidate[];
	presentIds: Set<string>;
} {
	const presentIds = new Set<string>();
	const candidates = specs.map((spec, index): CcipVectorCandidate => {
		const id = candidateId(index);
		if (spec.presentInRepo) presentIds.add(id);
		const score: CcipVectorCandidate = {
			mediaId: id,
			cosineDistance: spec.distanceMilli / 1000,
		};
		if (spec.regionKind === "null") score.matchedRegionId = null;
		else if (spec.regionKind === "id") score.matchedRegionId = regionId(index);
		if (spec.matchedKind) score.matchedKind = spec.matchedKind;
		return score;
	});
	return { candidates, presentIds };
}

function ccipModel(history: CcipHistory): CcipSnapshot {
	if (history.mode === "byMedia") {
		if (history.anchorState === "missing-media") {
			return {
				outcome: "rejected",
				error: `Media not found: ${anchorId}`,
				storeGetCalls: 0,
				storeSearchCalls: 0,
				findByIdsCalls: 0,
			};
		}
		if (
			history.anchorState !== "ready-equal" &&
			history.anchorState !== "ready-newer"
		) {
			return {
				outcome: "rejected",
				error: "CCIP vector is missing or stale for the anchor media",
				storeGetCalls: 1,
				storeSearchCalls: 0,
				findByIdsCalls: 0,
			};
		}
	}

	const storeGetCalls = history.mode === "byMedia" ? 1 : 0;
	if (history.offset >= history.topK) {
		return {
			outcome: "ok",
			mediaIds: [],
			scores: [],
			total: 0,
			storeGetCalls,
			storeSearchCall: null,
			findByIdsCalls: 0,
		};
	}

	const { candidates, presentIds } = materializeCandidates(history.candidates);
	const storeTotal = candidates.length + history.extraTotal;
	const storeSearchCall: SearchStoreCall = {
		vectorTag: history.mode === "byMedia" ? 0.5 : 0.9,
		vectorLength: 4,
		limit: Math.min(history.limit, history.topK - history.offset),
		offset: history.offset,
		mediaSourceId: history.mediaSourceId,
		hasScopeKey: history.scope !== undefined,
		scope: history.scope,
		excludeOrAnchorId: anchorId,
	};

	if (candidates.length === 0) {
		return {
			outcome: "ok",
			mediaIds: [],
			scores: [],
			total: 0,
			storeGetCalls,
			storeSearchCall,
			findByIdsCalls: 0,
		};
	}

	const visible = candidates.filter((item) => presentIds.has(item.mediaId));
	return {
		outcome: "ok",
		mediaIds: visible.map((item) => item.mediaId),
		scores: visible,
		total: Math.min(storeTotal, history.topK),
		storeGetCalls,
		storeSearchCall,
		findByIdsCalls: 1,
	};
}

function embeddingModel(history: EmbeddingHistory): EmbeddingSnapshot {
	if (history.mode === "byMedia" && history.anchorMissing) {
		return {
			outcome: "rejected",
			error: "Anchor media not found",
			encodeImageCalls: 0,
			encodeTextCalls: 0,
			upsertCalls: 0,
			storeSearchCalls: 0,
			findByIdsCalls: 0,
		};
	}

	const encodeImageCalls =
		history.mode === "byMedia" && !history.anchorCached ? 1 : 0;
	const encodeTextCalls = history.mode === "byText" ? 1 : 0;
	const upsertCalls = encodeImageCalls;
	const encodedText = history.mode === "byText" ? history.text.trim() : null;

	if (history.offset >= history.topK) {
		return {
			outcome: "ok",
			mediaIds: [],
			scores: [],
			total: 0,
			encodeImageCalls,
			encodeTextCalls,
			upsertCalls,
			encodedText,
			storeSearchCall: null,
			findByIdsCalls: 0,
		};
	}

	const { candidates, presentIds } = materializeCandidates(history.candidates);
	const storeTotal = candidates.length + history.extraTotal;
	const expectedScope: SimilarityScope | undefined =
		history.mode === "byText" ? undefined : (history.scope ?? "all");
	const vectorTag =
		history.mode === "byText"
			? 0.3
			: history.mode === "byVector"
				? 0.9
				: history.anchorCached
					? 0.5
					: 0.7;

	const storeSearchCall: SearchStoreCall = {
		vectorTag,
		vectorLength: EMBEDDING_GEMMA_DIMENSIONS,
		limit: Math.min(history.limit, history.topK - history.offset),
		offset: history.offset,
		mediaSourceId: history.mediaSourceId,
		hasScopeKey: expectedScope !== undefined,
		scope: expectedScope,
		excludeOrAnchorId: history.mode === "byText" ? undefined : anchorId,
	};

	const visible = candidates.filter((item) => presentIds.has(item.mediaId));
	return {
		outcome: "ok",
		mediaIds: visible.map((item) => item.mediaId),
		scores: visible,
		total: Math.min(storeTotal, history.topK),
		encodeImageCalls,
		encodeTextCalls,
		upsertCalls,
		encodedText,
		storeSearchCall,
		findByIdsCalls: 1,
	};
}

function makeAnchorCcipRecord(state: CcipAnchorState): CcipVectorRecord | null {
	if (state === "missing-vector" || state === "missing-media") return null;
	return {
		mediaId: anchorId,
		mediaSourceId: state === "wrong-source" ? sourceBId : sourceAId,
		vector: [0.5, 0.25, 0.1, 0],
		model: state === "wrong-model" ? "legacy-ccip" : CCIP_MODEL,
		embeddingVersion:
			state === "wrong-version"
				? CCIP_EMBEDDING_VERSION + 1
				: CCIP_EMBEDDING_VERSION,
		mediaModifiedAt: modifiedAt,
		extractedAt:
			state === "stale-time"
				? staleExtractedAt
				: state === "ready-newer"
					? new Date(freshExtractedAt.getTime() + 5000)
					: freshExtractedAt,
	};
}

function makeUnexpectedError(): Error {
	return new Error("Unexpected port call");
}

function makeCcipService(history: CcipHistory) {
	const { candidates, presentIds } = materializeCandidates(history.candidates);
	const storeTotal = candidates.length + history.extraTotal;
	const anchorMedia =
		history.anchorState === "missing-media"
			? null
			: makeMedia(anchorId, sourceAId);
	const anchorRecord = makeAnchorCcipRecord(history.anchorState);
	let storeGetCalls = 0;
	let storeSearchCalls = 0;
	let storeSearchCall: SearchStoreCall | null = null;
	let findByIdsCalls = 0;

	const mediaRepository: Pick<MediaReader, "findById" | "findByIds"> = {
		findById: async (id) => (id === anchorId ? anchorMedia : null),
		findByIds: async (ids) => {
			findByIdsCalls++;
			const rows = ids
				.filter((id) => presentIds.has(id))
				.map((id) => makeMedia(id, history.mediaSourceId ?? sourceAId));
			return history.reverseRepoOrder ? rows.toReversed() : rows;
		},
	};

	const sourceRepository: Pick<SourceRepository, "findById"> = {
		findById: async () => {
			throw makeUnexpectedError();
		},
	};

	const vectorStore: Pick<ICcipVectorStore, "get" | "search"> = {
		get: async (mediaId, query) => {
			storeGetCalls++;
			if (
				mediaId !== anchorId ||
				query.model !== CCIP_MODEL ||
				query.embeddingVersion !== CCIP_EMBEDDING_VERSION
			) {
				return null;
			}
			return anchorRecord;
		},
		search: async (vector, limit, query, offset, anchorMediaId) => {
			storeSearchCalls++;
			storeSearchCall = {
				vectorTag: vector[0] ?? -1,
				vectorLength: vector.length,
				limit,
				offset,
				mediaSourceId: query.mediaSourceId,
				hasScopeKey: "scope" in query,
				scope: query.scope,
				excludeOrAnchorId: anchorMediaId,
			};
			return { candidates, total: storeTotal };
		},
	};

	const service = new CcipVectorService({
		mediaRepository,
		sourceRepository: sourceRepository as SourceRepository,
		taggingService: {} as ITaggingService,
		vectorStore: vectorStore as ICcipVectorStore,
	});

	return async (): Promise<CcipSnapshot> => {
		try {
			const result =
				history.mode === "byMedia"
					? await service.searchSimilar(
							anchorId,
							history.topK,
							history.mediaSourceId,
							history.limit,
							history.offset,
							history.scope,
						)
					: await service.searchSimilarByVector(
							[0.9, 0.1, 0, 0],
							anchorId,
							history.topK,
							history.mediaSourceId,
							history.limit,
							history.offset,
							history.scope,
						);
			return {
				outcome: "ok",
				mediaIds: result.media.map((item) => item.id),
				scores: result.scores,
				total: result.total,
				storeGetCalls,
				storeSearchCall,
				findByIdsCalls,
			};
		} catch (error) {
			return {
				outcome: "rejected",
				error: error instanceof Error ? error.message : String(error),
				storeGetCalls,
				storeSearchCalls,
				findByIdsCalls,
			};
		}
	};
}

function makeEmbeddingService(history: EmbeddingHistory) {
	const { candidates, presentIds } = materializeCandidates(history.candidates);
	const storeTotal = candidates.length + history.extraTotal;
	const anchorMedia = history.anchorMissing
		? null
		: makeMedia(anchorId, sourceAId);
	const cachedRecord: ImageEmbedding | null = history.anchorCached
		? {
				mediaId: anchorId,
				vector: makeEmbeddingVector(0.5),
				model: EMBEDDING_GEMMA_MODEL,
				version: EMBEDDING_GEMMA_VERSION,
				mediaModifiedAt: modifiedAt,
			}
		: null;
	let encodeImageCalls = 0;
	let encodeTextCalls = 0;
	let upsertCalls = 0;
	let encodedText: string | null = null;
	let storeSearchCalls = 0;
	let storeSearchCall: SearchStoreCall | null = null;
	let findByIdsCalls = 0;

	const mediaRepository: Pick<MediaReader, "findById" | "findByIds"> = {
		findById: async (id) => (id === anchorId ? anchorMedia : null),
		findByIds: async (ids) => {
			findByIdsCalls++;
			const rows = ids
				.filter((id) => presentIds.has(id))
				.map((id) => makeMedia(id, history.mediaSourceId ?? sourceAId));
			return history.reverseRepoOrder ? rows.toReversed() : rows;
		},
	};

	const sourceRepository: Pick<SourceRepository, "findById"> = {
		findById: async (id) =>
			id === sourceAId || id === sourceBId ? makeLocalSource(id) : null,
	};

	const encoder: IEmbeddingEncoder = {
		encodeImage: async () => {
			encodeImageCalls++;
			return makeEmbeddingVector(0.7);
		},
		encodeText: async (text) => {
			encodeTextCalls++;
			encodedText = text;
			return makeEmbeddingVector(0.3);
		},
	};

	const store: IEmbeddingStore = {
		get: async (mediaId) => (mediaId === anchorId ? cachedRecord : null),
		upsert: async () => {
			upsertCalls++;
		},
		search: async (vector, options) => {
			storeSearchCalls++;
			storeSearchCall = {
				vectorTag: vector[0] ?? -1,
				vectorLength: vector.length,
				limit: options.limit,
				offset: options.offset,
				mediaSourceId: options.mediaSourceId,
				hasScopeKey: "scope" in options,
				scope: options.scope,
				excludeOrAnchorId: options.excludeMediaId,
			};
			return { candidates, total: storeTotal };
		},
	};

	const service = new EmbeddingSearchService({
		mediaRepository,
		sourceRepository: sourceRepository as SourceRepository,
		encoder,
		store,
		resolveVideoThumbnail: async () => {
			throw makeUnexpectedError();
		},
	});

	return async (): Promise<EmbeddingSnapshot> => {
		try {
			const result =
				history.mode === "byMedia"
					? await service.searchSimilar(
							anchorId,
							history.topK,
							history.mediaSourceId,
							history.limit,
							history.offset,
							history.scope,
						)
					: history.mode === "byVector"
						? await service.searchSimilarByVector(
								makeEmbeddingVector(0.9),
								anchorId,
								history.topK,
								history.mediaSourceId,
								history.limit,
								history.offset,
								history.scope,
							)
						: await service.searchText({
								text: history.text,
								mediaSourceId: history.mediaSourceId,
								topK: history.topK,
								limit: history.limit,
								offset: history.offset,
							});
			return {
				outcome: "ok",
				mediaIds: result.media.map((item) => item.id),
				scores: result.scores,
				total: result.total,
				encodeImageCalls,
				encodeTextCalls,
				upsertCalls,
				encodedText,
				storeSearchCall,
				findByIdsCalls,
			};
		} catch (error) {
			return {
				outcome: "rejected",
				error: error instanceof Error ? error.message : String(error),
				encodeImageCalls,
				encodeTextCalls,
				upsertCalls,
				storeSearchCalls,
				findByIdsCalls,
			};
		}
	};
}

const candidateArbitrary: fc.Arbitrary<CandidateSpec> = fc.record({
	distanceMilli: fc.integer({ min: 0, max: 2000 }),
	regionKind: fc.constantFrom("omitted", "null", "id"),
	matchedKind: fc.constantFrom(undefined, ...matchedKinds),
	presentInRepo: fc.boolean(),
});

const ccipLawId = "ccip-similarity-and-vector-anchor";
const ccipOmittedScopeFixed = "omit scope key when scope is undefined";
const ccipMissingMediaFixed =
	"filter missing media and keep rank order with reversed repo results";
const ccipOffsetShortCircuitFixed =
	"short-circuit when offset reaches topK without calling store search";
const ccipByVectorWithoutAnchorFixed =
	"search by vector even when anchor media and stored vector are missing";
const ccipStaleAnchorFixed = "reject stale anchor without searching store";

oracleProperty({
	id: ccipLawId,
	law: {
		statement:
			"offset >= topK short-circuits to an empty response without calling the store; search requests clamp limit to topK - offset and omit scope when undefined; empty candidate lists return total 0 without calling findByIds; non-empty results preserve candidate rank order, filter missing media identically across media and scores, preserve matchedRegionId and matchedKind, and cap total at topK; searchSimilar rejects missing or stale anchors while searchSimilarByVector searches directly.",
		authority:
			"CcipVectorService.searchSimilar/searchSimilarByVector JSDoc, ICcipVectorStore.search port contract, and SimilarMediaScore schema.",
		limits:
			"Uses fake mediaRepository, sourceRepository, taggingService, and vectorStore ports; verifies orchestration, query forwarding, rank/filter alignment, and anchor freshness checks. Excludes pgvector cosine math, DB joins, and HTTP routing.",
	},
	owns: [
		"src/services/ccip-vector-service.ts#CcipVectorService.searchSimilar",
		"src/services/ccip-vector-service.ts#CcipVectorService.searchSimilarByVector",
	],
	histories: {
		arbitrary: fc.record({
			mode: fc.constantFrom("byMedia", "byVector"),
			anchorState: fc.constantFrom(...ccipAnchorStates),
			topK: fc.integer({ min: 1, max: 25 }),
			limit: fc.integer({ min: 1, max: 25 }),
			offset: fc.integer({ min: 0, max: 30 }),
			mediaSourceId: fc.constantFrom(...sourceFilters),
			scope: fc.constantFrom(...scopes),
			candidates: fc.array(candidateArbitrary, { maxLength: 8 }),
			extraTotal: fc.integer({ min: 0, max: 20 }),
			reverseRepoOrder: fc.boolean(),
		}),
		runs: 100,
		fixedSeeds: [977],
		fixed: [
			{
				name: ccipOmittedScopeFixed,
				history: {
					mode: "byMedia",
					anchorState: "ready-equal",
					topK: 10,
					limit: 8,
					offset: 2,
					mediaSourceId: sourceAId,
					scope: undefined,
					candidates: [
						{
							distanceMilli: 100,
							regionKind: "id",
							matchedKind: "manual",
							presentInRepo: true,
						},
					],
					extraTotal: 5,
					reverseRepoOrder: false,
				},
			},
			{
				name: ccipMissingMediaFixed,
				history: {
					mode: "byMedia",
					anchorState: "ready-newer",
					topK: 5,
					limit: 10,
					offset: 1,
					mediaSourceId: undefined,
					scope: "crop",
					candidates: [
						{
							distanceMilli: 50,
							regionKind: "id",
							matchedKind: "manual",
							presentInRepo: true,
						},
						{
							distanceMilli: 120,
							regionKind: "id",
							matchedKind: "person",
							presentInRepo: false,
						},
						{
							distanceMilli: 250,
							regionKind: "null",
							matchedKind: "full",
							presentInRepo: true,
						},
					],
					extraTotal: 9,
					reverseRepoOrder: true,
				},
			},
			{
				name: ccipOffsetShortCircuitFixed,
				history: {
					mode: "byMedia",
					anchorState: "ready-equal",
					topK: 5,
					limit: 20,
					offset: 5,
					mediaSourceId: sourceAId,
					scope: "all",
					candidates: [
						{
							distanceMilli: 100,
							regionKind: "omitted",
							matchedKind: undefined,
							presentInRepo: true,
						},
					],
					extraTotal: 10,
					reverseRepoOrder: false,
				},
			},
			{
				name: ccipByVectorWithoutAnchorFixed,
				history: {
					mode: "byVector",
					anchorState: "missing-media",
					topK: 4,
					limit: 10,
					offset: 3,
					mediaSourceId: sourceBId,
					scope: "media",
					candidates: [
						{
							distanceMilli: 200,
							regionKind: "null",
							matchedKind: "full",
							presentInRepo: true,
						},
					],
					extraTotal: 8,
					reverseRepoOrder: false,
				},
			},
			{
				name: ccipStaleAnchorFixed,
				history: {
					mode: "byMedia",
					anchorState: "stale-time",
					topK: 10,
					limit: 5,
					offset: 0,
					mediaSourceId: undefined,
					scope: "all",
					candidates: [],
					extraTotal: 3,
					reverseRepoOrder: false,
				},
			},
			{
				name: "return total 0 without findByIds when store returns no candidates",
				history: {
					mode: "byMedia",
					anchorState: "ready-equal",
					topK: 10,
					limit: 5,
					offset: 0,
					mediaSourceId: undefined,
					scope: "all",
					candidates: [],
					extraTotal: 7,
					reverseRepoOrder: false,
				},
			},
		],
	},
	model: ccipModel,
	async driver(history, observe) {
		const run = makeCcipService(history);
		observe("search", await run());
	},
	check: (_history, trace, expected) =>
		differs("ccip similarity search", ccipLawId, trace, [
			{ checkpoint: "search", value: expected },
		]) ?? pass,
	calibrations: [
		{
			name: "reject setting scope key when scope was omitted",
			law: ccipLawId,
			history: { fixed: ccipOmittedScopeFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						CcipSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							storeSearchCall: snapshot.storeSearchCall && {
								...snapshot.storeSearchCall,
								hasScopeKey: true,
								scope: "all",
							},
						},
					};
				}),
		},
		{
			name: "reject leaking missing media or misaligning scores and media",
			law: ccipLawId,
			history: { fixed: ccipMissingMediaFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						CcipSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							mediaIds: snapshot.mediaIds.toReversed(),
						},
					};
				}),
		},
		{
			name: "reject returning uncapped total exceeding topK",
			law: ccipLawId,
			history: { fixed: ccipMissingMediaFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						CcipSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							total: snapshot.total + 1,
						},
					};
				}),
		},
		{
			name: "reject calling store search when offset reaches topK",
			law: ccipLawId,
			history: { fixed: ccipOffsetShortCircuitFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						CcipSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							storeSearchCall: {
								vectorTag: 0.5,
								vectorLength: 4,
								limit: 0,
								offset: 5,
								mediaSourceId: sourceAId,
								hasScopeKey: true,
								scope: "all",
								excludeOrAnchorId: anchorId,
							},
						},
					};
				}),
		},
		{
			name: "reject searchSimilarByVector failing on missing anchor media",
			law: ccipLawId,
			history: { fixed: ccipByVectorWithoutAnchorFixed },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						outcome: "rejected",
						error: `Media not found: ${anchorId}`,
						storeGetCalls: 0,
						storeSearchCalls: 0,
						findByIdsCalls: 0,
					} satisfies CcipSnapshot,
				})),
		},
		{
			name: "reject searchSimilar succeeding with a stale anchor",
			law: ccipLawId,
			history: { fixed: ccipStaleAnchorFixed },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: {
						outcome: "ok",
						mediaIds: [],
						scores: [],
						total: 0,
						storeGetCalls: 1,
						storeSearchCall: null,
						findByIdsCalls: 0,
					} satisfies CcipSnapshot,
				})),
		},
	],
});

const embeddingLawId = "embedding-mutual-and-text-scope-separation";
const embeddingDefaultScopeFixed =
	"default scope to all for searchSimilar when omitted";
const embeddingVectorDefaultScopeFixed =
	"default scope to all for searchSimilarByVector when omitted";
const embeddingTextScopeUnsetFixed =
	"leave scope unset and excludeMediaId undefined for searchText";
const embeddingTextOffsetShortCircuitFixed =
	"short-circuit searchText when offset reaches topK after encoding text";
const embeddingMissingMediaFixed =
	"preserve candidate rank order and filter missing media for EmbeddingSearchService";

oracleProperty({
	id: embeddingLawId,
	law: {
		statement:
			"searchSimilar and searchSimilarByVector default scope to 'all' when omitted and forward explicit scopes with excludeMediaId set to the anchor media ID; searchText leaves scope unset and excludeMediaId undefined so text search remains restricted to full media; offset >= topK short-circuits without calling store search or findByIds; search requests clamp limit to topK - offset; returned media and scores stay 1:1 aligned in candidate rank order with missing media filtered out and total capped at topK.",
		authority:
			"EmbeddingSearchService mutual-similarity and text-search contract, semanticSearchRequestSchema, and IEmbeddingStore.search port contract.",
		limits:
			"Uses fake mediaRepository, sourceRepository, encoder, store, and thumbnail resolver ports with deterministic 768-dimensional vectors. Excludes pgvector SQL execution, model inference, and HTTP routing.",
	},
	owns: [
		"src/services/embedding-search-service.ts#EmbeddingSearchService.searchSimilar",
		"src/services/embedding-search-service.ts#EmbeddingSearchService.searchSimilarByVector",
		"src/services/embedding-search-service.ts#EmbeddingSearchService.searchText",
	],
	histories: {
		arbitrary: fc.record({
			mode: fc.constantFrom("byMedia", "byVector", "byText"),
			anchorMissing: fc.boolean(),
			anchorCached: fc.boolean(),
			topK: fc.integer({ min: 1, max: 25 }),
			limit: fc.integer({ min: 1, max: 25 }),
			offset: fc.integer({ min: 0, max: 30 }),
			mediaSourceId: fc.constantFrom(...sourceFilters),
			scope: fc.constantFrom(...scopes),
			text: fc.constantFrom(
				"sunset",
				"  blue hair  ",
				"studio portrait",
				"forest path",
			),
			candidates: fc.array(candidateArbitrary, { maxLength: 8 }),
			extraTotal: fc.integer({ min: 0, max: 20 }),
			reverseRepoOrder: fc.boolean(),
		}),
		runs: 100,
		fixedSeeds: [977],
		fixed: [
			{
				name: embeddingDefaultScopeFixed,
				history: {
					mode: "byMedia",
					anchorMissing: false,
					anchorCached: true,
					topK: 10,
					limit: 6,
					offset: 2,
					mediaSourceId: sourceAId,
					scope: undefined,
					text: "sunset",
					candidates: [
						{
							distanceMilli: 100,
							regionKind: "id",
							matchedKind: "manual",
							presentInRepo: true,
						},
					],
					extraTotal: 12,
					reverseRepoOrder: false,
				},
			},
			{
				name: "encode and upsert uncached anchor when searching by media with crop scope",
				history: {
					mode: "byMedia",
					anchorMissing: false,
					anchorCached: false,
					topK: 8,
					limit: 4,
					offset: 0,
					mediaSourceId: undefined,
					scope: "crop",
					text: "sunset",
					candidates: [
						{
							distanceMilli: 80,
							regionKind: "id",
							matchedKind: "person",
							presentInRepo: true,
						},
					],
					extraTotal: 2,
					reverseRepoOrder: false,
				},
			},
			{
				name: embeddingVectorDefaultScopeFixed,
				history: {
					mode: "byVector",
					anchorMissing: true,
					anchorCached: false,
					topK: 4,
					limit: 10,
					offset: 3,
					mediaSourceId: sourceBId,
					scope: undefined,
					text: "sunset",
					candidates: [
						{
							distanceMilli: 200,
							regionKind: "null",
							matchedKind: "full",
							presentInRepo: true,
						},
					],
					extraTotal: 6,
					reverseRepoOrder: false,
				},
			},
			{
				name: embeddingMissingMediaFixed,
				history: {
					mode: "byVector",
					anchorMissing: false,
					anchorCached: true,
					topK: 5,
					limit: 10,
					offset: 1,
					mediaSourceId: undefined,
					scope: "media",
					text: "sunset",
					candidates: [
						{
							distanceMilli: 50,
							regionKind: "null",
							matchedKind: "full",
							presentInRepo: true,
						},
						{
							distanceMilli: 150,
							regionKind: "id",
							matchedKind: "manual",
							presentInRepo: false,
						},
						{
							distanceMilli: 250,
							regionKind: "omitted",
							matchedKind: undefined,
							presentInRepo: true,
						},
					],
					extraTotal: 9,
					reverseRepoOrder: true,
				},
			},
			{
				name: embeddingTextScopeUnsetFixed,
				history: {
					mode: "byText",
					anchorMissing: true,
					anchorCached: false,
					topK: 10,
					limit: 5,
					offset: 1,
					mediaSourceId: sourceAId,
					scope: "crop",
					text: "  blue hair  ",
					candidates: [
						{
							distanceMilli: 180,
							regionKind: "null",
							matchedKind: "full",
							presentInRepo: true,
						},
					],
					extraTotal: 15,
					reverseRepoOrder: false,
				},
			},
			{
				name: embeddingTextOffsetShortCircuitFixed,
				history: {
					mode: "byText",
					anchorMissing: false,
					anchorCached: false,
					topK: 5,
					limit: 20,
					offset: 5,
					mediaSourceId: undefined,
					scope: "all",
					text: "studio portrait",
					candidates: [
						{
							distanceMilli: 100,
							regionKind: "omitted",
							matchedKind: undefined,
							presentInRepo: true,
						},
					],
					extraTotal: 4,
					reverseRepoOrder: false,
				},
			},
			{
				name: "preserve capped store total for empty candidate list in EmbeddingSearchService",
				history: {
					mode: "byText",
					anchorMissing: false,
					anchorCached: false,
					topK: 10,
					limit: 5,
					offset: 0,
					mediaSourceId: undefined,
					scope: undefined,
					text: "forest path",
					candidates: [],
					extraTotal: 6,
					reverseRepoOrder: false,
				},
			},
		],
	},
	model: embeddingModel,
	async driver(history, observe) {
		const run = makeEmbeddingService(history);
		observe("search", await run());
	},
	check: (_history, trace, expected) =>
		differs("embedding similarity search", embeddingLawId, trace, [
			{ checkpoint: "search", value: expected },
		]) ?? pass,
	calibrations: [
		{
			name: "reject searchText forwarding scope all instead of leaving scope unset",
			law: embeddingLawId,
			history: { fixed: embeddingTextScopeUnsetFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						EmbeddingSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							storeSearchCall: snapshot.storeSearchCall && {
								...snapshot.storeSearchCall,
								hasScopeKey: true,
								scope: "all",
							},
						},
					};
				}),
		},
		{
			name: "reject searchSimilar omitting scope instead of defaulting to all",
			law: embeddingLawId,
			history: { fixed: embeddingDefaultScopeFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						EmbeddingSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							storeSearchCall: snapshot.storeSearchCall && {
								...snapshot.storeSearchCall,
								hasScopeKey: false,
								scope: undefined,
							},
						},
					};
				}),
		},
		{
			name: "reject searchSimilarByVector defaulting to media instead of all",
			law: embeddingLawId,
			history: { fixed: embeddingVectorDefaultScopeFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						EmbeddingSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							storeSearchCall: snapshot.storeSearchCall && {
								...snapshot.storeSearchCall,
								scope: "media",
							},
						},
					};
				}),
		},
		{
			name: "reject misaligning scores and media when missing rows are filtered",
			law: embeddingLawId,
			history: { fixed: embeddingMissingMediaFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						EmbeddingSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							mediaIds: snapshot.mediaIds.toReversed(),
						},
					};
				}),
		},
		{
			name: "reject returning uncapped total exceeding topK",
			law: embeddingLawId,
			history: { fixed: embeddingDefaultScopeFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						EmbeddingSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							total: snapshot.total + 3,
						},
					};
				}),
		},
		{
			name: "reject calling store search when offset reaches topK",
			law: embeddingLawId,
			history: { fixed: embeddingTextOffsetShortCircuitFixed },
			corrupt: (trace) =>
				trace.map((entry) => {
					const snapshot = entry.value as Extract<
						EmbeddingSnapshot,
						{ outcome: "ok" }
					>;
					return {
						...entry,
						value: {
							...snapshot,
							storeSearchCall: {
								vectorTag: 0.3,
								vectorLength: EMBEDDING_GEMMA_DIMENSIONS,
								limit: 0,
								offset: 5,
								mediaSourceId: undefined,
								hasScopeKey: false,
								scope: undefined,
								excludeOrAnchorId: undefined,
							},
						},
					};
				}),
		},
	],
});
