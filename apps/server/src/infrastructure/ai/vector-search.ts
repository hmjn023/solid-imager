import "@solid-imager/core/ark-config";
import type { SimilarityScope } from "@solid-imager/core/search";
import type { SimilarMediaScore } from "@solid-imager/core/tagging";
import { bindJsonb, type DrizzleExecutor } from "@solid-imager/db";
import {
	ccipEmbeddings,
	imageEmbeddings,
	regionImageEmbeddings,
	medias,
	mediaRegions,
	regionProcessingStates,
} from "@solid-imager/db/schema";
import { and, sql, type SQL } from "drizzle-orm";
import {
	coercedIntSchema,
	coercedNumberSchema,
} from "@solid-imager/core/primitives";
import { type } from "arktype";

type Search = {
	space: "ccip" | "gemma2";
	literal: string;
	model: string;
	embeddingVersion: number;
	scope: SimilarityScope;
	profile: Record<string, unknown>;
	activeOnly?: boolean;
	excludeMediaId?: string;
	mediaSourceId?: string;
	topK?: number;
	limit: number;
	offset: number;
};
const rowsSchema = type({
	mediaId: "string.uuid",
	matchedRegionId: "string.uuid | null",
	matchedKind: "'full' | 'manual' | 'person'",
	cosineDistance: coercedNumberSchema,
	total: coercedIntSchema,
}).array();

function branch(q: Search, crop: boolean, approximate: boolean) {
	const ccip = q.space === "ccip";
	const table = ccip
		? ccipEmbeddings
		: crop
			? regionImageEmbeddings
			: imageEmbeddings;
	// Only the inner, explicitly approximate scan may use the distance index.
	const source =
		approximate && !crop
			? sql`(select * from ${table} order by embedding <=> ${q.literal}::vector limit 2000)`
			: sql`${table}`;
	const join =
		ccip || crop
			? sql`join ${mediaRegions} r on v.region_id=r.id join ${medias} m on r.media_id=m.id`
			: sql`join ${medias} m on v.media_id=m.id`;
	const filters = and(
		sql`v.searchable and v.model=${q.model}`,
		ccip
			? sql`v.embedding_version=${q.embeddingVersion} and v.extracted_at>=m.modified_at`
			: sql`v.version=${q.embeddingVersion} and v.media_modified_at=date_trunc('milliseconds',m.modified_at) and m.media_type in ('image','video')`,
		q.activeOnly !== false ? sql`m.status='active'` : undefined,
		q.excludeMediaId ? sql`m.id<>${q.excludeMediaId}` : undefined,
		q.mediaSourceId ? sql`m.source_id=${q.mediaSourceId}` : undefined,
		crop
			? sql`r.kind<>'full' and r.state='registered' and r.source_modified_at=m.modified_at and m.media_type='image'
 and s.task_kind=${q.space} and s.status='ready' and s.completed_revision=s.requested_revision
 and s.input->>'sourceRevision'=r.source_revision and s.input @> ${bindJsonb(q.profile)}
 and (s.input->'box'->>0)::real=r.x and (s.input->'box'->>1)::real=r.y
 and (s.input->'box'->>2)::real=r.width and (s.input->'box'->>3)::real=r.height`
			: ccip
				? sql`r.kind='full'`
				: undefined,
	);
	return sql`select m.id media_id, ${crop ? sql`r.id region_id,r.kind::text kind` : sql`null::uuid region_id,'full'::text kind`},
 (v.embedding <=> ${q.literal}::vector)+0 cosine_distance from ${source} v ${join}
 ${crop ? sql`join ${regionProcessingStates} s on s.region_id=r.id` : sql``} where ${filters}`;
}

function bestPerMedia(candidates: SQL) {
	return sql`select distinct on (media_id) * from (${candidates}) candidates
 order by media_id,cosine_distance,(kind='full') desc,region_id`;
}
function ranking(q: Search, approximate: boolean, cap?: number) {
	const full = branch(q, false, approximate);
	if (q.scope === "media") return full;
	const crops = bestPerMedia(branch(q, true, false));
	if (q.scope === "crop") return crops;
	// Each branch contributes at most one row per image. A row past K in
	// either branch already has K distinct images ahead of it in the union.
	const top = (query: SQL) =>
		cap
			? sql`(${query} order by cosine_distance,media_id limit ${cap})`
			: sql`(${query})`;
	return bestPerMedia(
		sql`${top(full)} union all ${top(sql`select * from (${crops}) best_crop`)}`,
	);
}

const MAX_RANKS = 1000;
type Ranking = { snapshot: string; scores: SimilarMediaScore[] };
const caches = new WeakMap<object, Map<string, Ranking>>();
const snapshot = sql<
	string | null
>`case when pg_current_xact_id_if_assigned() is null then pg_current_snapshot()::text end`;

async function readRanking(
	db: DrizzleExecutor,
	q: Search,
	approximate: boolean,
	cap?: number,
) {
	const best = ranking(q, approximate, cap);
	const query = db
		.select({
			mediaId: sql<string>`media_id`,
			matchedRegionId: sql<string | null>`region_id`,
			matchedKind: sql<string>`kind`,
			cosineDistance: sql<number>`cosine_distance`,
			total: cap ? sql<number>`0` : sql<number>`count(*) over()`,
		})
		.from(sql`(${best}) best_per_media`)
		.orderBy(sql`cosine_distance,media_id`)
		.limit(cap ?? q.limit)
		.offset(cap ? 0 : q.offset);
	const rows = rowsSchema.assert(await query);
	return {
		scores: rows.map(
			({ mediaId, matchedRegionId, matchedKind, cosineDistance }) => ({
				mediaId,
				matchedRegionId,
				matchedKind,
				cosineDistance,
			}),
		),
		total: cap ? rows.length : (rows[0]?.total ?? 0),
	};
}

export async function searchVectors(db: DrizzleExecutor, q: Search) {
	const cap = q.topK;
	if (!cap || cap > MAX_RANKS) {
		const { scores, total } = await readRanking(db, q, false);
		return { candidates: scores, total };
	}
	// ANN can miss most of a deep page. Choose once for the entire requested
	// ranking, never by offset, and keep filtered searches exact.
	const approximate =
		process.env.SOLID_IMAGER_SIMILARITY_HNSW === "1" &&
		cap <= 20 &&
		!q.mediaSourceId &&
		q.scope !== "crop";
	const key = JSON.stringify({
		...q,
		limit: undefined,
		offset: undefined,
		approximate,
	});
	const client =
		"$client" in db && db.$client instanceof Object ? db.$client : db;
	const cache = caches.get(client) ?? new Map<string, Ranking>();
	caches.set(client, cache);
	// A write changes the visible transaction snapshot. Never reuse results
	// within a writing transaction, which can also see its own changes.
	const [before] = await db.select({ snapshot }).from(sql`(values(1)) probe`);
	const cached = cache.get(key);
	let scores =
		cached && before.snapshot && cached.snapshot === before.snapshot
			? cached.scores
			: undefined;
	if (!scores) {
		if (approximate) {
			const result = await db.transaction(async (tx) => {
				await tx.execute(
					sql`select set_config('hnsw.ef_search','1000',true),set_config('hnsw.iterative_scan','relaxed_order',true)`,
				);
				return readRanking(tx, q, true, cap);
			});
			if (result.total === cap) scores = result.scores;
		}
		scores ??= (await readRanking(db, q, false, cap)).scores;
		if (before.snapshot) {
			const [after] = await db
				.select({ snapshot })
				.from(sql`(values(1)) probe`);
			if (before.snapshot === after.snapshot) {
				cache.set(key, { snapshot: before.snapshot, scores });
				if (cache.size > 8) cache.delete(cache.keys().next().value ?? "");
			}
		}
	}
	const candidates = scores
		.slice(q.offset, q.offset + q.limit)
		.map((score) => ({ ...score }));
	return { candidates, total: candidates.length ? scores.length : 0 };
}
