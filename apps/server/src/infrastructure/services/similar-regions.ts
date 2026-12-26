import "@solid-imager/core/ark-config";
import { type SQL, and, eq, inArray, ne, sql } from "drizzle-orm";
import { type } from "arktype";
import {
	CCIP_EMBEDDING_VERSION,
	CCIP_MODEL,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	type SimilarityModel,
} from "@solid-imager/core/search";
import type {
	RegionRef,
	RegionSimilarityStatus,
	SimilarRegionsInput,
	SimilarRegionsResult,
} from "@solid-imager/core/tagging";
import {
	regionVectorInputSchema,
	type RegionVectorKind,
} from "@solid-imager/core/processing";
import { bindJsonb, regionVectorRevision } from "@solid-imager/db";
import {
	mediaRegions as r,
	medias as m,
	ccipEmbeddings as e,
	regionImageEmbeddings as re,
	imageEmbeddings as ie,
	regionProcessingStates as s,
} from "@solid-imager/db/schema";
import { db } from "../db";
import {
	currentRegionVectorProfile,
	vectorInput,
} from "../jobs/region-vectors";
import { regionSource } from "./region-source";

const PAGE_SIZE = 192;

type SimilarRegionMatch = SimilarRegionsResult["matches"][number];

function cosineExpr(
	column: typeof e.embedding | typeof re.embedding | typeof ie.embedding,
	anchor: number[] | "anchor" | "metadata",
) {
	return Array.isArray(anchor)
		? sql<number>`(${column} <=> ${JSON.stringify(anchor)}::vector) + 0`.mapWith(
				Number,
			)
		: sql<number>`0`;
}

function vectors(
	sourceId: string | undefined,
	condition: SQL | undefined,
	anchor: number[] | "anchor" | "metadata",
	taskKind: RegionVectorKind,
) {
	const baseWhere = and(
		condition,
		sourceId ? eq(m.mediaSourceId, sourceId) : undefined,
		eq(m.status, "active"),
		eq(m.mediaType, "image"),
		ne(r.kind, "full"),
		eq(r.state, "registered"),
		eq(r.sourceModifiedAt, m.modifiedAt),
		eq(s.taskKind, taskKind),
		eq(s.status, "ready"),
		eq(s.completedRevision, s.requestedRevision),
		sql`${s.input}->>'sourceRevision' = ${r.sourceRevision}`,
	);
	if (taskKind === "gemma2") {
		const cosine = cosineExpr(re.embedding, anchor);
		return db
			.select({
				region: r,
				mediaSourceId: m.mediaSourceId,
				vector: anchor === "anchor" ? re.embedding : sql<null>`null`,
				input: s.input,
				revision: s.requestedRevision,
				stamp: sql<string>`${re.extractedAt}::text`.as("stamp"),
				cosine: cosine.as("cosine"),
			})
			.from(r)
			.innerJoin(m, eq(m.id, r.mediaId))
			.innerJoin(re, eq(re.regionId, r.id))
			.innerJoin(s, eq(s.regionId, r.id))
			.where(
				and(
					baseWhere,
					eq(re.model, EMBEDDING_GEMMA_MODEL),
					eq(re.version, EMBEDDING_GEMMA_VERSION),
					sql`${re.mediaModifiedAt} = date_trunc('milliseconds', ${m.modifiedAt})`,
					sql`${re.embedding} <#> ${re.embedding} < 0`,
				),
			);
	}
	const cosine = cosineExpr(e.embedding, anchor);
	return db
		.select({
			region: r,
			mediaSourceId: m.mediaSourceId,
			vector: anchor === "anchor" ? e.embedding : sql<null>`null`,
			input: s.input,
			revision: s.requestedRevision,
			stamp: sql<string>`${e.extractedAt}::text`.as("stamp"),
			cosine: cosine.as("cosine"),
		})
		.from(r)
		.innerJoin(m, eq(m.id, r.mediaId))
		.innerJoin(e, eq(e.regionId, r.id))
		.innerJoin(s, eq(s.regionId, r.id))
		.where(
			and(
				baseWhere,
				eq(e.model, CCIP_MODEL),
				eq(e.embeddingVersion, CCIP_EMBEDDING_VERSION),
				sql`${e.extractedAt} >= ${m.modifiedAt}`,
				sql`${e.embedding} <#> ${e.embedding} < 0`,
			),
		);
}

type Vector = Awaited<ReturnType<typeof readAnchor>>;
async function readAnchor(
	input: SimilarRegionsInput,
	sourceId: string,
	taskKind: RegionVectorKind,
) {
	const [row] = await vectors(
		sourceId,
		and(
			eq(r.id, input.id),
			eq(r.mediaId, input.mediaId),
			eq(r.revision, input.revision),
		),
		"anchor",
		taskKind,
	);
	return row;
}

function current(
	row: Vector,
	source: Awaited<ReturnType<typeof regionSource>>,
	taskKind: RegionVectorKind,
) {
	const saved = regionVectorInputSchema(row.input);
	if (
		saved instanceof type.errors ||
		source.revision !== row.region.sourceRevision ||
		regionVectorRevision(saved) !== row.revision
	)
		return false;
	// Metadata and tag edits increment the row revision without changing the rendered pixels.
	const expected = vectorInput(
		source,
		{ ...row.region, revision: saved.revision },
		taskKind,
	);
	return regionVectorRevision(expected) === row.revision;
}

function isSameVectorRow(row: Vector, now: Vector | undefined): boolean {
	return Boolean(
		now &&
		now.region.revision === row.region.revision &&
		now.revision === row.revision &&
		now.stamp === row.stamp,
	);
}

async function queryFullMediaMatches(
	anchorVector: number[],
	anchorMediaId: string,
	sourceId: string | undefined,
	topK: number,
	taskKind: RegionVectorKind,
): Promise<SimilarRegionMatch[]> {
	const literal = JSON.stringify(anchorVector);
	if (taskKind === "gemma2") {
		const cosine = sql<number>`(${ie.embedding} <=> ${literal}::vector) + 0`;
		const rows = await db
			.select({
				mediaId: m.id,
				mediaSourceId: m.mediaSourceId,
				mediaType: m.mediaType,
				fileName: m.fileName,
				cosineDistance: cosine.as("cosine"),
			})
			.from(ie)
			.innerJoin(m, eq(m.id, ie.mediaId))
			.where(
				and(
					ne(m.id, anchorMediaId),
					sourceId ? eq(m.mediaSourceId, sourceId) : undefined,
					eq(m.status, "active"),
					inArray(m.mediaType, ["image", "video"]),
					eq(ie.model, EMBEDDING_GEMMA_MODEL),
					eq(ie.version, EMBEDDING_GEMMA_VERSION),
					sql`${ie.mediaModifiedAt} = date_trunc('milliseconds', ${m.modifiedAt})`,
					sql`${ie.embedding} <#> ${ie.embedding} < 0`,
				),
			)
			.orderBy(sql`cosine`, m.id)
			.limit(topK);
		return rows.map((row) => ({
			id: row.mediaId,
			mediaId: row.mediaId,
			mediaSourceId: row.mediaSourceId,
			mediaType:
				row.mediaType === "video" ? ("video" as const) : ("image" as const),
			kind: "full" as const,
			revision: 1,
			box: null,
			label: row.fileName,
			cosineDistance: Number(row.cosineDistance),
		}));
	}
	const cosine = sql<number>`(${e.embedding} <=> ${literal}::vector) + 0`;
	const rows = await db
		.select({
			regionId: r.id,
			mediaId: m.id,
			mediaSourceId: m.mediaSourceId,
			mediaType: m.mediaType,
			fileName: m.fileName,
			cosineDistance: cosine.as("cosine"),
		})
		.from(e)
		.innerJoin(r, eq(r.id, e.regionId))
		.innerJoin(m, eq(m.id, r.mediaId))
		.where(
			and(
				ne(m.id, anchorMediaId),
				sourceId ? eq(m.mediaSourceId, sourceId) : undefined,
				eq(m.status, "active"),
				inArray(m.mediaType, ["image", "video"]),
				eq(r.kind, "full"),
				eq(e.model, CCIP_MODEL),
				eq(e.embeddingVersion, CCIP_EMBEDDING_VERSION),
				sql`${e.extractedAt} >= ${m.modifiedAt}`,
				sql`${e.embedding} <#> ${e.embedding} < 0`,
			),
		)
		.orderBy(sql`cosine`, m.id)
		.limit(topK);
	return rows.map((row) => ({
		id: row.regionId,
		mediaId: row.mediaId,
		mediaSourceId: row.mediaSourceId,
		mediaType:
			row.mediaType === "video" ? ("video" as const) : ("image" as const),
		kind: "full" as const,
		revision: 1,
		box: null,
		label: row.fileName,
		cosineDistance: Number(row.cosineDistance),
	}));
}

function mergeMatchesByMedia(
	matches: SimilarRegionMatch[],
	topK: number,
): SimilarRegionMatch[] {
	const byMedia = new Map<string, SimilarRegionMatch>();
	for (const match of matches) {
		const existing = byMedia.get(match.mediaId);
		if (!existing) {
			byMedia.set(match.mediaId, match);
			continue;
		}
		if (match.cosineDistance < existing.cosineDistance) {
			byMedia.set(match.mediaId, match);
			continue;
		}
		if (match.cosineDistance === existing.cosineDistance) {
			const matchIsFull = match.kind === "full";
			const existingIsFull = existing.kind === "full";
			if (
				(matchIsFull && !existingIsFull) ||
				(matchIsFull === existingIsFull && match.id < existing.id)
			) {
				byMedia.set(match.mediaId, match);
			}
		}
	}
	return [...byMedia.values()]
		.sort(
			(a, b) =>
				a.cosineDistance - b.cosineDistance ||
				a.mediaId.localeCompare(b.mediaId) ||
				a.id.localeCompare(b.id),
		)
		.slice(0, topK);
}

export async function similarRegions(
	input: SimilarRegionsInput,
): Promise<SimilarRegionsResult> {
	const modelKey = input.model ?? "ccip";
	const scope = input.scope ?? "crop";
	const allSources = input.allSources ?? false;
	const taskKind: RegionVectorKind =
		modelKey === "embeddinggemma2" ? "gemma2" : "ccip";
	const policyVersion = `${scope}-${taskKind}-v1` as const;
	const empty: SimilarRegionsResult = {
		scope,
		model: modelKey,
		status: "unavailable",
		matches: [],
		policy: null,
	};
	const source = await regionSource(input.mediaId);
	const sourceId = source.mediaSourceId;
	const candidateSourceId = allSources ? undefined : sourceId;
	const anchor = await readAnchor(input, sourceId, taskKind);
	if (!anchor?.vector || !current(anchor, source, taskKind)) return empty;
	const {
		model,
		embeddingVersion,
		modelRevision,
		rendererVersion,
		transparent,
		provider,
		device,
	} = currentRegionVectorProfile(taskKind);
	const profile = {
		model,
		embeddingVersion,
		modelRevision,
		rendererVersion,
		transparent,
		provider,
		device,
	};
	const originals = new Map<string, typeof source | null>();
	const seen = new Set<string>();
	const cropMatches: SimilarRegionMatch[] = [];

	if (scope === "crop" || scope === "all") {
		// Keep pgvector order. Page past duplicate parents and stale regions until topK is filled.
		for (let offset = 0; cropMatches.length < input.topK; offset += PAGE_SIZE) {
			const rows = await vectors(
				candidateSourceId,
				and(
					ne(r.mediaId, input.mediaId),
					sql`${s.input} @> ${bindJsonb(profile)}`,
				),
				anchor.vector,
				taskKind,
			)
				.orderBy(sql`cosine`, r.mediaId, r.id)
				.limit(PAGE_SIZE)
				.offset(offset);

			if (!rows.length) break;
			const live = await vectors(
				candidateSourceId,
				inArray(r.id, [input.id, ...rows.map((c) => c.region.id)]),
				"metadata",
				taskKind,
			);
			const byId = new Map(live.map((row) => [row.region.id, row]));
			if (
				!isSameVectorRow(anchor, byId.get(anchor.region.id)) ||
				!current(anchor, await regionSource(input.mediaId), taskKind)
			) {
				return empty;
			}

			for (const row of rows) {
				if (!isSameVectorRow(row, byId.get(row.region.id))) continue;
				const { mediaId, id: regionId } = row.region;
				if (seen.has(mediaId)) continue;
				if (!originals.has(mediaId))
					originals.set(mediaId, await regionSource(mediaId).catch(() => null));
				const original = originals.get(mediaId);
				if (!original || !current(row, original, taskKind)) continue;
				const { kind, x, y, width, height, label, revision } = row.region;
				if (
					kind === "full" ||
					x === null ||
					y === null ||
					width === null ||
					height === null
				)
					continue;
				seen.add(mediaId);
				cropMatches.push({
					id: regionId,
					mediaId,
					mediaSourceId: row.mediaSourceId,
					mediaType: "image",
					kind,
					revision,
					box: { x, y, width, height },
					label: label ?? "",
					cosineDistance: row.cosine,
				});
				if (cropMatches.length === input.topK) break;
			}
			if (rows.length < PAGE_SIZE) break;
		}
	}

	let mediaMatches: SimilarRegionMatch[] = [];
	if (scope === "media" || scope === "all") {
		mediaMatches = await queryFullMediaMatches(
			anchor.vector,
			input.mediaId,
			candidateSourceId,
			input.topK,
			taskKind,
		);
		const [liveAnchor] = await vectors(
			sourceId,
			eq(r.id, input.id),
			"metadata",
			taskKind,
		);
		if (
			!isSameVectorRow(anchor, liveAnchor) ||
			!current(anchor, await regionSource(input.mediaId), taskKind)
		) {
			return empty;
		}
	}

	const matches =
		scope === "crop"
			? cropMatches
			: scope === "media"
				? mediaMatches
				: mergeMatchesByMedia([...cropMatches, ...mediaMatches], input.topK);

	return {
		scope,
		model: modelKey,
		status: "ready",
		policy: {
			version: policyVersion,
			model,
			embeddingVersion,
			modelRevision,
			rendererVersion,
			transparent,
			metric: "cosine",
		},
		matches,
	};
}

/** Check the same vector constraints as search without loading embeddings or ranking matches. */
export async function regionSimilarityStatus(
	input: Pick<RegionRef, "id" | "mediaId">,
): Promise<RegionSimilarityStatus> {
	const condition = and(eq(r.id, input.id), eq(r.mediaId, input.mediaId));
	const tasks = await db
		.select({ kind: s.taskKind, status: s.status })
		.from(s)
		.innerJoin(r, eq(r.id, s.regionId))
		.where(and(condition, eq(r.state, "registered"), ne(r.kind, "full")));
	// Polling in-flight tasks must not read or hash the original image.
	let source: Awaited<ReturnType<typeof regionSource>> | undefined;
	for (const kind of ["ccip", "gemma2"] as const) {
		if (!tasks.some((task) => task.kind === kind && task.status === "ready"))
			continue;
		const [row] = await vectors(undefined, condition, "metadata", kind);
		if (!row) continue;
		source ??= await regionSource(input.mediaId);
		if (current(row, source, kind)) {
			return {
				status: "ready",
				model: kind === "ccip" ? "ccip" : "embeddinggemma2",
			};
		}
	}
	if (
		tasks.some(
			(task) => task.status === "pending" || task.status === "in_progress",
		)
	)
		return { status: "pending" };
	return {
		status: tasks.some((task) => task.status === "failed")
			? "failed"
			: "missing",
	};
}

/** Loads and verifies the current vector for a registered region anchor. */
export async function readCurrentRegionAnchorVector(
	anchorRegionId: string,
	model: SimilarityModel,
	expectedMediaId?: string,
): Promise<{ vector: number[]; anchorMediaId: string }> {
	const taskKind: RegionVectorKind =
		model === "embeddinggemma2" ? "gemma2" : "ccip";
	const modelLabel = model === "embeddinggemma2" ? "EmbeddingGemma 2" : "CCIP";
	const [row] = await vectors(
		undefined,
		and(
			eq(r.id, anchorRegionId),
			expectedMediaId ? eq(r.mediaId, expectedMediaId) : undefined,
		),
		"anchor",
		taskKind,
	);
	if (!row?.vector) {
		throw new Error(
			`${modelLabel} vector is missing or stale for the anchor region`,
		);
	}
	const source = await regionSource(row.region.mediaId);
	if (!current(row, source, taskKind)) {
		throw new Error(
			`${modelLabel} vector is missing or stale for the anchor region`,
		);
	}
	return { vector: row.vector, anchorMediaId: row.region.mediaId };
}
