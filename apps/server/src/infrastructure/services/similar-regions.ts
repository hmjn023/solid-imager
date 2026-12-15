import { type SQL, and, eq, ne, sql, inArray } from "drizzle-orm";
import { CCIP_MODEL, CCIP_EMBEDDING_VERSION } from "@solid-imager/core/search";
import {
	compareCrops,
	type SimilarRegionsInput,
	type SimilarRegionsResult,
} from "@solid-imager/core/tagging";
import { regionVectorInputSchema } from "@solid-imager/core/processing";
import { regionVectorRevision } from "@solid-imager/db";
import {
	mediaRegions as r,
	medias as m,
	ccipEmbeddings as e,
	regionProcessingStates as s,
} from "@solid-imager/db/schema";
import { db } from "../db";
import { vectorInput } from "../jobs/region-vectors";
import { regionSource } from "./region-source";
import { taggingService } from "./tagging-service";

export const regionSearchEnabled = () =>
	process.env.EXPERIMENTAL_REGION_SEARCH === "1";
const CANDIDATE_LIMIT = 192;

function vectors(
	sourceId: string,
	condition: SQL | undefined,
	anchor?: number[],
) {
	const cosine = anchor
		? sql<number>`(${e.embedding} <=> ${JSON.stringify(anchor)}::vector) + 0`.mapWith(
				Number,
			)
		: sql<number>`0`;
	return db
		.select({
			region: r,
			vector: e.embedding,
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
				condition,
				eq(m.mediaSourceId, sourceId),
				eq(m.mediaType, "image"),
				ne(r.kind, "full"),
				eq(r.state, "registered"),
				eq(r.sourceModifiedAt, m.modifiedAt),
				eq(e.model, CCIP_MODEL),
				eq(e.embeddingVersion, CCIP_EMBEDDING_VERSION),
				eq(s.taskKind, "ccip"),
				eq(s.status, "ready"),
				eq(s.completedRevision, s.requestedRevision),
				sql`${s.input}->>'sourceRevision' = ${r.sourceRevision}`,
				sql`${e.embedding} <#> ${e.embedding} < 0`,
			),
		);
}

type Vector = Awaited<ReturnType<typeof readAnchor>>;
async function readAnchor(input: SimilarRegionsInput, sourceId: string) {
	const [row] = await vectors(
		sourceId,
		and(
			eq(r.id, input.id),
			eq(r.mediaId, input.mediaId),
			eq(r.revision, input.revision),
		),
	);
	return row;
}
function current(
	row: Vector,
	source: Awaited<ReturnType<typeof regionSource>>,
) {
	const saved = regionVectorInputSchema.safeParse(row.input);
	if (
		!saved.success ||
		source.revision !== row.region.sourceRevision ||
		regionVectorRevision(saved.data) !== row.revision
	)
		return false;
	// Metadata and tag edits increment the row revision without changing the rendered pixels.
	const expected = vectorInput(
		source,
		{ ...row.region, revision: saved.data.revision },
		"ccip",
	);
	return regionVectorRevision(expected) === row.revision;
}
export async function similarRegions(
	input: SimilarRegionsInput,
): Promise<SimilarRegionsResult> {
	const empty: SimilarRegionsResult = {
		scope: "crop",
		status: "unavailable",
		matches: [],
		truncated: false,
		policy: null,
	};
	if (!regionSearchEnabled()) return { ...empty, status: "disabled" };
	const source = await regionSource(input.mediaId);
	const sourceId = source.mediaSourceId;
	const anchor = await readAnchor(input, sourceId);
	if (!anchor || !current(anchor, source)) return empty;
	const {
		model,
		embeddingVersion,
		modelRevision,
		rendererVersion,
		transparent,
		provider,
		device,
	} = vectorInput(source, anchor.region, "ccip");
	const profile = {
		model,
		embeddingVersion,
		modelRevision,
		rendererVersion,
		transparent,
		provider,
		device,
	};
	const rows = await vectors(
		sourceId,
		and(
			ne(r.mediaId, input.mediaId),
			sql`${s.input} @> ${JSON.stringify(profile)}::jsonb`,
		),
		anchor.vector,
	)
		.orderBy(sql`cosine`, r.mediaId, r.id)
		.limit(CANDIDATE_LIMIT + 1);
	const candidates = rows.slice(0, CANDIDATE_LIMIT);
	const distances = candidates.length
		? await taggingService.getCcipDistances(
				anchor.vector,
				candidates.map((c) => c.vector),
			)
		: [];
	if (
		distances.length !== candidates.length ||
		distances.some((d) => !Number.isFinite(d))
	)
		throw new Error("Invalid CCIP distances");
	// Recheck publication after asynchronous inference. Never return a superseded crop.
	const live = await vectors(
		sourceId,
		inArray(r.id, [input.id, ...candidates.map((c) => c.region.id)]),
	);
	const byId = new Map(live.map((row) => [row.region.id, row]));
	const unchanged = (row: Vector) => {
		const now = byId.get(row.region.id);
		return (
			now &&
			now.region.revision === row.region.revision &&
			now.revision === row.revision &&
			now.stamp === row.stamp
		);
	};
	if (!unchanged(anchor) || !current(anchor, await regionSource(input.mediaId)))
		return empty;
	// Check the original before committing to a winner. A stale sibling must
	// not hide another, current crop of the same parent.
	const ranked = candidates
		.map((row, i) => ({
			row,
			mediaId: row.region.mediaId,
			regionId: row.region.id,
			cosine: row.cosine,
			distance: distances[i],
		}))
		.filter(({ row }) => unchanged(row))
		.sort(compareCrops);
	const originals = new Map<string, typeof source | null>();
	const seen = new Set<string>();
	const matches: SimilarRegionsResult["matches"] = [];
	for (const { row, mediaId, regionId, cosine, distance } of ranked) {
		if (seen.has(mediaId)) continue;
		if (!originals.has(mediaId))
			originals.set(mediaId, await regionSource(mediaId).catch(() => null));
		const original = originals.get(mediaId);
		if (!original || !current(row, original)) continue;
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
		matches.push({
			id: regionId,
			mediaId,
			mediaSourceId: sourceId,
			kind,
			revision,
			box: { x, y, width, height },
			label: label ?? "",
			cosineDistance: cosine,
			ccipDistance: distance,
		});
		if (matches.length === input.topK) break;
	}
	return {
		scope: "crop",
		status: "ready",
		policy: {
			version: "crop-ccip-v1",
			model,
			embeddingVersion,
			modelRevision,
			rendererVersion,
			transparent,
			candidateLimit: CANDIDATE_LIMIT,
		},
		matches,
		truncated: rows.length > CANDIDATE_LIMIT,
	};
}
