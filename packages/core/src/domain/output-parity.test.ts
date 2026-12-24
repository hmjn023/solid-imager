import { describe, expect, it } from "vitest";
import * as ark from "../validation";
import {
	authorChangeOutput,
	authorListOutput,
	authorMediaPageOutput,
	authorOutput,
} from "./authors/author-output";
import {
	authorChangeResultSchema,
	authorMediaPageSchema,
	authorSchema,
} from "./authors/schemas";
import { characterSchema } from "./characters/schemas";
import {
	characterOutput,
	ipOutput,
	mediaTagListOutput,
	projectOutput,
	tagOutput,
} from "./contract/entity-output";
import { ipSchema } from "./ips/schemas";
import {
	bulkMediaOutput,
	mediaActivityOutput,
	mediaOutput,
	mediaSearchOutput,
	relatedMediaOutput,
	similarMediaOutput,
} from "./media/media-output";
import {
	bulkMediaOperationResultSchema,
	mediaActivitySchema,
	mediaSchema,
	mediaSearchResponseSchema,
	relatedMediaResponseSchema,
	similarMediaSearchResponseSchema,
	tagSchema,
} from "./media/schemas";
import { projectSchema } from "./projects/schemas";
import {
	EMBEDDING_GEMMA_DIMENSIONS,
	embeddingResponseSchema,
} from "./search/embedding";
import {
	distancesOutput,
	embeddingOutput,
	healthOutput,
	mediaCcipOutput,
	startJobOutput,
	targetCountOutput,
	vectorStatusOutput,
} from "./tagging/ai-output";
import {
	regionSearchOutput,
	regionsOutput,
	regionTargetsOutput,
} from "./tagging/region-output";
import { regionSchema, regionTargetSchema } from "./tagging/regions";
import {
	aiHealthResponseSchema,
	batchTargetCountResponseSchema,
	ccipDistancesResponseSchema,
	ccipVectorStatusSchema,
	mediaCcipResponseSchema,
	startCcipExtractionResponseSchema,
} from "./tagging/schemas";
import { tagResponseSchema } from "./tags/schemas";

type StandardResult =
	| { value: unknown; issues?: undefined }
	| { issues: readonly unknown[] };

interface StandardLike {
	readonly "~standard": {
		readonly validate: (
			value: unknown,
		) => StandardResult | Promise<StandardResult>;
	};
}

async function assertParity(
	wire: StandardLike,
	runtime: StandardLike,
	cases: {
		label: string;
		input: unknown;
		expectValid: boolean;
		expectedOutput?: unknown;
	}[],
) {
	for (const testCase of cases) {
		const wireResult = await wire["~standard"].validate(testCase.input);
		const runtimeResult = await runtime["~standard"].validate(testCase.input);
		const wireOk = !wireResult.issues;
		const runtimeOk = !runtimeResult.issues;
		expect(wireOk, `${testCase.label}: wire`).toBe(testCase.expectValid);
		expect(runtimeOk, `${testCase.label}: runtime`).toBe(testCase.expectValid);
		if (wireOk && runtimeOk) {
			expect(runtimeResult.value, `${testCase.label}: parity`).toStrictEqual(
				wireResult.value,
			);
			if ("expectedOutput" in testCase) {
				expect(
					wireResult.value,
					`${testCase.label}: wire expected`,
				).toStrictEqual(testCase.expectedOutput);
				expect(
					runtimeResult.value,
					`${testCase.label}: runtime expected`,
				).toStrictEqual(testCase.expectedOutput);
			}
		}
	}
}

const UUID1 = "01950000-0000-7000-8000-000000000001";
const UUID2 = "01950000-0000-7000-8000-000000000002";
const ISO = "2026-01-15T12:34:56.000Z";
const DATE = new Date(ISO);

const validMedia = {
	id: UUID1,
	mediaSourceId: UUID2,
	filePath: "sub/image.png",
	fileName: "image.png",
	mediaType: "image",
	width: 1024,
	height: 768,
	fileSize: 12345,
	description: "desc",
	createdAt: ISO,
	modifiedAt: DATE.getTime(),
	indexedAt: DATE,
	status: "active",
};

const normalizedMedia = {
	id: UUID1,
	mediaSourceId: UUID2,
	filePath: "sub/image.png",
	fileName: "image.png",
	mediaType: "image",
	width: 1024,
	height: 768,
	fileSize: 12345,
	description: "desc",
	createdAt: new Date(ISO),
	modifiedAt: new Date(ISO),
	indexedAt: new Date(ISO),
	status: "active",
};

describe("published wire schema vs @ark/aot output validator parity", () => {
	it("matches on media, search, related, similar, activity, and bulk outputs", async () => {
		await assertParity(mediaSchema, mediaOutput, [
			{
				label: "valid media with extra key and mixed date inputs",
				input: { ...validMedia, extra: "stripped" },
				expectValid: true,
				expectedOutput: normalizedMedia,
			},
			{
				label: "malformed array date []",
				input: { ...validMedia, createdAt: [] },
				expectValid: false,
			},
			{
				label: "malformed array date [2025]",
				input: { ...validMedia, createdAt: [2025] },
				expectValid: false,
			},
			{
				label: "invalid uuid",
				input: { ...validMedia, id: "not-a-uuid" },
				expectValid: false,
			},
		]);

		await assertParity(mediaSearchResponseSchema, mediaSearchOutput, [
			{
				label: "search response with cursor and extra keys",
				input: {
					media: [{ ...validMedia, secret: "drop" }],
					total: 1,
					nextCursor: { id: UUID1, value: ISO, total: 1, extra: true },
					extraRoot: 123,
				},
				expectValid: true,
				expectedOutput: {
					media: [normalizedMedia],
					total: 1,
					nextCursor: { id: UUID1, value: ISO, total: 1 },
				},
			},
			{
				label: "search response with null nextCursor",
				input: { media: [], total: 0, nextCursor: null },
				expectValid: true,
				expectedOutput: { media: [], total: 0, nextCursor: null },
			},
			{
				label: "search response with omitted nextCursor",
				input: { media: [], total: 0 },
				expectValid: true,
				expectedOutput: { media: [], total: 0 },
			},
			{
				label: "search response with negative cursor total",
				input: {
					media: [],
					total: 0,
					nextCursor: { id: UUID1, value: null, total: -1 },
				},
				expectValid: false,
			},
		]);

		const { filePath: _omitted, ...safeMedia } = validMedia;
		const { filePath: _omittedNorm, ...normalizedSafeMedia } = normalizedMedia;
		await assertParity(relatedMediaResponseSchema, relatedMediaOutput, [
			{
				label: "valid related media strips filePath",
				input: {
					items: [
						{ media: { ...safeMedia, filePath: "strip-me" }, reasons: ["tag"] },
					],
					recommendations: [],
					similarityStatus: "available",
				},
				expectValid: true,
				expectedOutput: {
					items: [{ media: normalizedSafeMedia, reasons: ["tag"] }],
					recommendations: [],
					similarityStatus: "available",
				},
			},
			{
				label: "empty reasons rejected",
				input: {
					items: [{ media: safeMedia, reasons: [] }],
					recommendations: [],
					similarityStatus: "available",
				},
				expectValid: false,
			},
		]);

		await assertParity(similarMediaSearchResponseSchema, similarMediaOutput, [
			{
				label: "valid similar search",
				input: {
					media: [validMedia],
					total: 1,
					scores: [
						{ mediaId: UUID1, cosineDistance: 0.12, matchedKind: "full" },
					],
				},
				expectValid: true,
			},
			{
				label: "invalid matchedKind",
				input: {
					media: [validMedia],
					total: 1,
					scores: [
						{ mediaId: UUID1, cosineDistance: 0.12, matchedKind: "bad" },
					],
				},
				expectValid: false,
			},
		]);

		await assertParity(mediaActivitySchema, mediaActivityOutput, [
			{
				label: "valid activity with nullable date",
				input: { rating: 5, favorite: true, viewCount: 3, lastViewedAt: null },
				expectValid: true,
			},
			{
				label: "activity with ISO date",
				input: { rating: 0, favorite: false, viewCount: 0, lastViewedAt: ISO },
				expectValid: true,
			},
			{
				label: "activity rating out of range",
				input: { rating: 6, favorite: false, viewCount: 0, lastViewedAt: null },
				expectValid: false,
			},
			{
				label: "activity malformed array date",
				input: { rating: 1, favorite: false, viewCount: 0, lastViewedAt: [] },
				expectValid: false,
			},
		]);

		await assertParity(bulkMediaOperationResultSchema, bulkMediaOutput, [
			{
				label: "mixed bulk outcomes",
				input: {
					success: false,
					items: [
						{ mediaId: UUID1, status: "succeeded", extra: 1 },
						{
							mediaId: UUID2,
							status: "failed",
							error: "boom",
							retryable: true,
						},
						{ mediaId: UUID1, status: "not_processed", error: "skipped" },
					],
				},
				expectValid: true,
			},
			{
				label: "invalid bulk status",
				input: {
					success: true,
					items: [{ mediaId: UUID1, status: "unknown" }],
				},
				expectValid: false,
			},
		]);
	});

	it("matches on entity and author outputs including defaults and extra-key stripping", async () => {
		const named = {
			id: UUID1,
			name: "Sample",
			description: null,
			createdAt: ISO,
			updatedAt: DATE,
		};

		await assertParity(ipSchema, ipOutput, [
			{
				label: "valid ip",
				input: { ...named, source: "manual", extra: 1 },
				expectValid: true,
			},
			{
				label: "bad date ip",
				input: { ...named, source: "manual", createdAt: [] },
				expectValid: false,
			},
		]);

		await assertParity(projectSchema, projectOutput, [
			{
				label: "valid project",
				input: { ...named, archivedAt: null },
				expectValid: true,
			},
			{
				label: "archived project",
				input: { ...named, archivedAt: ISO },
				expectValid: true,
			},
			{
				label: "invalid archivedAt",
				input: { ...named, archivedAt: {} },
				expectValid: false,
			},
		]);

		const normalizedNamed = {
			id: UUID1,
			name: "Sample",
			description: null,
			createdAt: new Date(ISO),
			updatedAt: new Date(ISO),
		};

		await assertParity(characterSchema, characterOutput, [
			{
				label: "character absent ips defaults to []",
				input: { ...named, extra: true },
				expectValid: true,
				expectedOutput: { ...normalizedNamed, ips: [] },
			},
			{
				label: "character undefined ips defaults to []",
				input: { ...named, ips: undefined },
				expectValid: true,
				expectedOutput: { ...normalizedNamed, ips: [] },
			},
			{
				label: "character explicit ips strips nested extra keys",
				input: { ...named, ips: [{ id: UUID2, name: "IP", x: 1 }] },
				expectValid: true,
				expectedOutput: {
					...normalizedNamed,
					ips: [{ id: UUID2, name: "IP" }],
				},
			},
		]);

		await assertParity(tagResponseSchema, tagOutput, [
			{
				label: "valid tag response",
				input: {
					...named,
					attribute: null,
					color: "#fff",
					source: "user",
					authorId: UUID2,
				},
				expectValid: true,
			},
			{
				label: "invalid authorId",
				input: {
					...named,
					attribute: null,
					color: null,
					source: "user",
					authorId: "bad",
				},
				expectValid: false,
			},
		]);

		await assertParity(ark.array(tagSchema), mediaTagListOutput, [
			{
				label: "valid media tag list",
				input: [
					{
						...named,
						attribute: null,
						color: null,
						source: "ai",
						type: "positive",
						confidence: 0.9,
					},
				],
				expectValid: true,
			},
			{
				label: "invalid tag type",
				input: [
					{
						...named,
						attribute: null,
						color: null,
						source: "ai",
						type: "other",
					},
				],
				expectValid: false,
			},
		]);

		const validAuthor = {
			id: UUID1,
			name: "Artist",
			accountId: null,
			accounts: [
				{
					id: UUID2,
					authorId: UUID1,
					platform: "pixiv",
					accountId: "12345",
					remoteId: "12345",
					displayName: "Artist",
					profileUrl: "https://example.com/u/1",
					observedAt: ISO,
					createdAt: ISO,
					updatedAt: DATE,
				},
			],
			createdAt: ISO,
			updatedAt: DATE,
		};
		await assertParity(authorSchema, authorOutput, [
			{
				label: "valid author",
				input: { ...validAuthor, extra: "drop" },
				expectValid: true,
			},
			{
				label: "empty author name",
				input: { ...validAuthor, name: "" },
				expectValid: false,
			},
		]);
		await assertParity(authorSchema.array(), authorListOutput, [
			{ label: "author list", input: [validAuthor], expectValid: true },
		]);
		await assertParity(authorMediaPageSchema, authorMediaPageOutput, [
			{
				label: "author media page",
				input: {
					items: [
						{
							id: UUID1,
							mediaSourceId: UUID2,
							fileName: "a.png",
							modifiedAt: ISO,
							authors: [validAuthor],
							sourceUrls: ["https://example.com"],
						},
					],
					total: 1,
				},
				expectValid: true,
			},
		]);
		await assertParity(authorChangeResultSchema, authorChangeOutput, [
			{
				label: "valid change count",
				input: { changedCount: 2, extra: 1 },
				expectValid: true,
			},
			{
				label: "negative change count",
				input: { changedCount: -1 },
				expectValid: false,
			},
		]);
	});

	it("matches on region and AI outputs", async () => {
		const target = { kind: "character", id: UUID1, name: "Hero" };
		await assertParity(ark.array(regionTargetSchema), regionTargetsOutput, [
			{
				label: "valid targets",
				input: [{ ...target, extra: 1 }],
				expectValid: true,
			},
			{
				label: "invalid target kind",
				input: [{ ...target, kind: "bad" }],
				expectValid: false,
			},
		]);

		const region = {
			label: "face",
			description: "",
			favorite: false,
			rating: 3,
			id: UUID1,
			mediaId: UUID2,
			revision: 1,
			state: "registered",
			kind: "person",
			box: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
			stale: false,
			sourceWidth: 1000,
			sourceHeight: 800,
			score: 0.9,
			detector: "yolo",
			detectorVersion: "1",
			manualReason: null,
			viewedAt: null,
			links: [{ ...target, origin: "ai", confidence: 0.8 }],
		};
		await assertParity(ark.array(regionSchema), regionsOutput, [
			{
				label: "valid regions",
				input: [{ ...region, extra: true }],
				expectValid: true,
			},
			{
				label: "box exceeds 1.0",
				input: [{ ...region, box: { x: 0.8, y: 0, width: 0.5, height: 0.5 } }],
				expectValid: false,
			},
		]);
		await assertParity(
			ark.array(regionSchema.extend({ mediaSourceId: ark.uuid() })),
			regionSearchOutput,
			[
				{
					label: "valid region search",
					input: [{ ...region, mediaSourceId: UUID2 }],
					expectValid: true,
				},
			],
		);

		const nonzeroEmbedding = Array.from(
			{ length: EMBEDDING_GEMMA_DIMENSIONS },
			(_, i) => (i === 0 ? 1 : 0),
		);
		const zeroEmbedding = Array.from(
			{ length: EMBEDDING_GEMMA_DIMENSIONS },
			() => 0,
		);
		await assertParity(embeddingResponseSchema, embeddingOutput, [
			{
				label: "valid embedding",
				input: { feature: nonzeroEmbedding },
				expectValid: true,
			},
			{
				label: "zero embedding rejected",
				input: { feature: zeroEmbedding },
				expectValid: false,
			},
		]);
		await assertParity(ccipDistancesResponseSchema, distancesOutput, [
			{
				label: "valid distances",
				input: { distances: [0.1, 0.2] },
				expectValid: true,
			},
			{
				label: "bad distances",
				input: { distances: ["x"] },
				expectValid: false,
			},
		]);
		await assertParity(ccipVectorStatusSchema, vectorStatusOutput, [
			{
				label: "status ready with date",
				input: { status: "ready", extractedAt: ISO },
				expectValid: true,
				expectedOutput: { status: "ready", extractedAt: new Date(ISO) },
			},
			{
				label: "status missing without optional fields",
				input: { status: "missing" },
				expectValid: true,
				expectedOutput: { status: "missing" },
			},
			{
				label: "status explicit undefined optional field",
				input: { status: "missing", jobId: undefined },
				expectValid: true,
				expectedOutput: { status: "missing", jobId: undefined },
			},
			{
				label: "status malformed date []",
				input: { status: "ready", extractedAt: [] },
				expectValid: false,
			},
		]);
		await assertParity(aiHealthResponseSchema, healthOutput, [
			{
				label: "valid health",
				input: {
					status: "available",
					mode: "local",
					latencyMs: 12,
					message: null,
					checkedAt: ISO,
				},
				expectValid: true,
			},
			{
				label: "invalid health date",
				input: {
					status: "available",
					mode: "local",
					latencyMs: 12,
					message: null,
					checkedAt: [2025],
				},
				expectValid: false,
			},
		]);
		await assertParity(batchTargetCountResponseSchema, targetCountOutput, [
			{ label: "valid count", input: { count: 42 }, expectValid: true },
			{ label: "negative count", input: { count: -1 }, expectValid: false },
		]);
		await assertParity(startCcipExtractionResponseSchema, startJobOutput, [
			{
				label: "valid start job",
				input: { success: true, message: "ok", jobId: UUID1 },
				expectValid: true,
			},
			{
				label: "bad jobId",
				input: { success: true, message: "ok", jobId: "bad" },
				expectValid: false,
			},
		]);
		await assertParity(mediaCcipResponseSchema, mediaCcipOutput, [
			{
				label: "valid media ccip",
				input: { success: true, message: "ok" },
				expectValid: true,
			},
			{
				label: "valid media ccip with jobId",
				input: { success: true, message: "ok", jobId: UUID1 },
				expectValid: true,
			},
		]);
	});
});
