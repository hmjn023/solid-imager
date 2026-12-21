import { batchedWrite } from "@solid-imager/core/jobs";
import type {
	PublicationQueue,
	VectorJobAttempt,
} from "@solid-imager/core/jobs";
import type {
	IEmbeddingStore,
	RelatedEmbeddingReader,
	ImageEmbedding,
} from "@solid-imager/application/embeddings";
import {
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	embeddingVectorSchema,
} from "@solid-imager/core/search";
import {
	imageEmbeddings,
	mediaRegions,
	medias,
	regionImageEmbeddings,
	regionProcessingStates,
} from "@solid-imager/db/schema";
import {
	bindJsonb,
	requireJobTransaction,
	lockVectorWrite,
	type DrizzleExecutor,
} from "@solid-imager/db";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import { z } from "zod";
import { tryCurrentRegionVectorProfile } from "../jobs/region-vectors";

async function insertEmbeddings(
	database: DrizzleExecutor,
	records: ImageEmbedding[],
) {
	await database
		.insert(imageEmbeddings)
		.values(
			records.map((record) => ({
				mediaId: record.mediaId,
				embedding: record.vector,
				model: record.model,
				version: record.version,
				mediaModifiedAt: record.mediaModifiedAt,
			})),
		)
		.onConflictDoUpdate({
			target: [
				imageEmbeddings.mediaId,
				imageEmbeddings.model,
				imageEmbeddings.version,
			],
			set: {
				embedding: sql`excluded.embedding`,
				mediaModifiedAt: sql`excluded.media_modified_at`,
				updatedAt: new Date(),
			},
			setWhere: sql`${imageEmbeddings.mediaModifiedAt} <= excluded.media_modified_at`,
		});
}
const saveEmbeddings = batchedWrite<ImageEmbedding>((tx, records) =>
	insertEmbeddings(requireJobTransaction(tx), records),
);

/** An independent image/text embedding space; CCIP vectors are never read here. */
export class PostgresEmbeddingStore
	implements IEmbeddingStore, RelatedEmbeddingReader
{
	constructor(
		private readonly database: DrizzleExecutor,
		private readonly getRegionVectorProfile: () => Record<
			string,
			unknown
		> = () => tryCurrentRegionVectorProfile("gemma2"),
	) {}

	async get(mediaId: string): Promise<ImageEmbedding | null> {
		const [row] = await this.database
			.select()
			.from(imageEmbeddings)
			.where(
				and(
					eq(imageEmbeddings.mediaId, mediaId),
					eq(imageEmbeddings.model, EMBEDDING_GEMMA_MODEL),
					eq(imageEmbeddings.version, EMBEDDING_GEMMA_VERSION),
				),
			);
		return row
			? {
					mediaId: row.mediaId,
					vector: embeddingVectorSchema.parse(row.embedding),
					model: row.model,
					version: row.version,
					mediaModifiedAt: row.mediaModifiedAt,
				}
			: null;
	}

	async upsert(
		record: ImageEmbedding,
		owner?: VectorJobAttempt,
	): Promise<void> {
		const embedding = embeddingVectorSchema.parse(record.vector);
		if (
			record.model !== EMBEDDING_GEMMA_MODEL ||
			record.version !== EMBEDDING_GEMMA_VERSION
		)
			throw new Error("Incompatible embedding space");
		const validated = { ...record, vector: embedding };
		if (owner) {
			const persist = async (tx: DrizzleExecutor, queue?: PublicationQueue) => {
				await lockVectorWrite(tx, owner, "extract_embedding_vector", [record]);
				await saveEmbeddings(tx, validated, queue);
				if (!owner.output)
					await lockVectorWrite(tx, owner, "extract_embedding_vector", [
						record,
					]);
			};
			if (owner.output)
				owner.output.write = (tx, queue) =>
					persist(requireJobTransaction(tx), queue);
			else await this.database.transaction(persist);
		} else await insertEmbeddings(this.database, [validated]);
	}

	/** A raw distance ORDER BY lets pgvector stop its HNSW scan at the requested limit. */
	async nearestRelated(vector: number[], anchorId: string, limit: number) {
		const literal = `[${embeddingVectorSchema.parse(vector).join(",")}]`;
		const distance = sql<number>`${imageEmbeddings.embedding} <=> ${literal}::vector`;
		return this.database.transaction(async (tx) => {
			await tx.execute(sql`select set_config('hnsw.ef_search', ${String(limit)}, true),
				set_config('hnsw.iterative_scan', 'strict_order', true)`);
			const rows = await tx
				.select({
					mediaId: imageEmbeddings.mediaId,
					cosineDistance: distance.mapWith(Number),
				})
				.from(imageEmbeddings)
				.where(
					and(
						eq(imageEmbeddings.model, EMBEDDING_GEMMA_MODEL),
						eq(imageEmbeddings.version, EMBEDDING_GEMMA_VERSION),
						sql`${imageEmbeddings.mediaId} <> ${anchorId}`,
						// Keep eligibility inside the limited scan, including for stale embeddings.
						sql`exists (select 1 from ${medias} where ${medias.id} = ${imageEmbeddings.mediaId}
					and ${medias.status} = 'active' and ${medias.mediaType} in ('image','video')
					and ${imageEmbeddings.mediaModifiedAt} = date_trunc('milliseconds', ${medias.modifiedAt})
					offset 0)`,
					),
				)
				.orderBy(distance)
				.limit(limit);
			return rows.sort(
				(a, b) =>
					a.cosineDistance - b.cosineDistance ||
					a.mediaId.localeCompare(b.mediaId),
			);
		});
	}

	async search(
		vector: number[],
		options: Parameters<IEmbeddingStore["search"]>[1],
	) {
		const literal = `[${embeddingVectorSchema.parse(vector).join(",")}]`;
		const scope = options.scope ?? "media";
		const activeOnly = options.activeOnly ?? true;
		const mediaFilters = and(
			eq(imageEmbeddings.model, EMBEDDING_GEMMA_MODEL),
			eq(imageEmbeddings.version, EMBEDDING_GEMMA_VERSION),
			// Drizzle maps timestamps to Date (millisecond precision).
			sql`${imageEmbeddings.mediaModifiedAt} = date_trunc('milliseconds', ${medias.modifiedAt})`,
			sql`${imageEmbeddings.embedding} <#> ${imageEmbeddings.embedding} < 0`,
			inArray(medias.mediaType, ["image", "video"]),
			activeOnly ? eq(medias.status, "active") : undefined,
			options.mediaSourceId
				? eq(medias.mediaSourceId, options.mediaSourceId)
				: undefined,
			options.excludeMediaId
				? sql`${medias.id} <> ${options.excludeMediaId}`
				: undefined,
		);
		const cropFilters = and(
			ne(mediaRegions.kind, "full"),
			eq(mediaRegions.state, "registered"),
			eq(mediaRegions.sourceModifiedAt, medias.modifiedAt),
			eq(medias.mediaType, "image"),
			eq(regionImageEmbeddings.model, EMBEDDING_GEMMA_MODEL),
			eq(regionImageEmbeddings.version, EMBEDDING_GEMMA_VERSION),
			sql`${regionImageEmbeddings.mediaModifiedAt} = date_trunc('milliseconds', ${medias.modifiedAt})`,
			sql`${regionImageEmbeddings.embedding} <#> ${regionImageEmbeddings.embedding} < 0`,
			eq(regionProcessingStates.taskKind, "gemma2"),
			eq(regionProcessingStates.status, "ready"),
			eq(
				regionProcessingStates.completedRevision,
				regionProcessingStates.requestedRevision,
			),
			sql`${regionProcessingStates.input}->>'sourceRevision' = ${mediaRegions.sourceRevision}`,
			sql`${regionProcessingStates.input} @> ${bindJsonb(this.getRegionVectorProfile())}`,
			sql`(${regionProcessingStates.input}->'box'->>0)::real = ${mediaRegions.x}`,
			sql`(${regionProcessingStates.input}->'box'->>1)::real = ${mediaRegions.y}`,
			sql`(${regionProcessingStates.input}->'box'->>2)::real = ${mediaRegions.width}`,
			sql`(${regionProcessingStates.input}->'box'->>3)::real = ${mediaRegions.height}`,
			activeOnly ? eq(medias.status, "active") : undefined,
			options.mediaSourceId
				? eq(medias.mediaSourceId, options.mediaSourceId)
				: undefined,
			options.excludeMediaId
				? sql`${medias.id} <> ${options.excludeMediaId}`
				: undefined,
		);
		const mediaBranch = this.database
			.select({
				mediaId: sql<string>`${medias.id}`.as("media_id"),
				regionId: sql<string | null>`null::uuid`.as("region_id"),
				kind: sql<string>`'full'`.as("match_kind"),
				cosineDistance:
					sql<number>`(${imageEmbeddings.embedding} <=> ${literal}::vector) + 0`.as(
						"cosine_distance",
					),
			})
			.from(imageEmbeddings)
			.innerJoin(medias, eq(medias.id, imageEmbeddings.mediaId))
			.where(mediaFilters);
		const cropBranch = this.database
			.select({
				mediaId: sql<string>`${medias.id}`.as("media_id"),
				regionId: sql<string | null>`${mediaRegions.id}`.as("region_id"),
				kind: sql<string>`${mediaRegions.kind}`.as("match_kind"),
				cosineDistance:
					sql<number>`(${regionImageEmbeddings.embedding} <=> ${literal}::vector) + 0`.as(
						"cosine_distance",
					),
			})
			.from(regionImageEmbeddings)
			.innerJoin(
				mediaRegions,
				eq(mediaRegions.id, regionImageEmbeddings.regionId),
			)
			.innerJoin(medias, eq(medias.id, mediaRegions.mediaId))
			.innerJoin(
				regionProcessingStates,
				and(
					eq(regionProcessingStates.regionId, mediaRegions.id),
					eq(regionProcessingStates.taskKind, "gemma2"),
				),
			)
			.where(cropFilters);
		const candidates = (
			scope === "media"
				? mediaBranch
				: scope === "crop"
					? cropBranch
					: unionAll(mediaBranch, cropBranch)
		).as("embedding_candidates");
		const bestPerMedia = this.database.$with("best_per_media").as(
			this.database
				.selectDistinctOn([candidates.mediaId], {
					mediaId: candidates.mediaId,
					regionId: candidates.regionId,
					kind: candidates.kind,
					cosineDistance: candidates.cosineDistance,
				})
				.from(candidates)
				.orderBy(
					candidates.mediaId,
					candidates.cosineDistance,
					sql`CASE WHEN ${candidates.kind} = 'full' THEN 0 ELSE 1 END`,
					sql`${candidates.regionId} ASC NULLS FIRST`,
				),
		);
		const rows = await this.database
			.with(bestPerMedia)
			.select({
				mediaId: bestPerMedia.mediaId,
				regionId: bestPerMedia.regionId,
				kind: bestPerMedia.kind,
				cosineDistance: bestPerMedia.cosineDistance,
				total: sql<number>`count(*) over()`,
			})
			.from(bestPerMedia)
			.orderBy(bestPerMedia.cosineDistance, bestPerMedia.mediaId)
			.limit(options.limit)
			.offset(options.offset);
		const parsed = z
			.array(
				z.object({
					mediaId: z.uuid(),
					regionId: z.uuid().nullable(),
					kind: z.enum(["full", "manual", "person"]),
					cosineDistance: z.coerce.number(),
					total: z.coerce.number().int(),
				}),
			)
			.parse(rows);
		return {
			candidates: parsed.map(({ mediaId, regionId, kind, cosineDistance }) => ({
				mediaId,
				cosineDistance,
				matchedRegionId: kind === "full" ? null : regionId,
				matchedKind: kind,
			})),
			total: parsed[0]?.total ?? 0,
		};
	}
}
