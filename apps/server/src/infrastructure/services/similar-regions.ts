import { type SQL, and, eq, ne, sql, inArray } from "drizzle-orm";
import { CCIP_MODEL, CCIP_EMBEDDING_VERSION } from "@solid-imager/core/search";
import type {
	SimilarRegionsInput,
	SimilarRegionsResult,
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

export const regionSearchEnabled = () =>
	process.env.EXPERIMENTAL_REGION_SEARCH === "1";
const PAGE_SIZE = 192;

function vectors(
	sourceId: string,
	condition: SQL | undefined,
	anchor: number[] | "anchor" | "metadata",
) {
	const cosine = Array.isArray(anchor)
		? sql<number>`(${e.embedding} <=> ${JSON.stringify(anchor)}::vector) + 0`.mapWith(
				Number,
			)
		: sql<number>`0`;
	return db
		.select({
			region: r,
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
		"anchor",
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
		policy: null,
	};
	if (!regionSearchEnabled()) return { ...empty, status: "disabled" };
	const source = await regionSource(input.mediaId);
	const sourceId = source.mediaSourceId;
	const anchor = await readAnchor(input, sourceId);
	if (!anchor?.vector || !current(anchor, source)) return empty;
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
	const originals = new Map<string, typeof source | null>();
	const seen = new Set<string>();
	const matches: SimilarRegionsResult["matches"] = [];
	// Keep pgvector order. Page past duplicate parents and stale regions until topK is filled.
	for (let offset = 0; matches.length < input.topK; offset += PAGE_SIZE) {
		const rows = await vectors(
			sourceId,
			and(
				ne(r.mediaId, input.mediaId),
				sql`${s.input} @> ${JSON.stringify(profile)}::jsonb`,
			),
			anchor.vector,
		)
			.orderBy(sql`cosine`, r.mediaId, r.id)
			.limit(PAGE_SIZE)
			.offset(offset);

		if (!rows.length) break;
		const live = await vectors(
			sourceId,
			inArray(r.id, [input.id, ...rows.map((c) => c.region.id)]),
			"metadata",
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
		if (
			!unchanged(anchor) ||
			!current(anchor, await regionSource(input.mediaId))
		)
			return empty;

		for (const row of rows) {
			if (!unchanged(row)) continue;
			const { mediaId, id: regionId } = row.region;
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
				cosineDistance: row.cosine,
			});
			if (matches.length === input.topK) break;
		}
		if (rows.length < PAGE_SIZE) break;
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
			metric: "cosine",
		},
		matches,
	};
}
