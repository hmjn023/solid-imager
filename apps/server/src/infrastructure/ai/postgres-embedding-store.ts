import { searchVectors } from "./vector-search";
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
import { imageEmbeddings, medias } from "@solid-imager/db/schema";
import {
	requireJobTransaction,
	lockVectorWrite,
	type DrizzleExecutor,
} from "@solid-imager/db";
import { and, eq, sql } from "drizzle-orm";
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
		const executor: DrizzleExecutor = this.database;
		const [row] = await executor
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
					vector: embeddingVectorSchema.assert(row.embedding),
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
		const embedding = embeddingVectorSchema.assert(record.vector);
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
		const literal = `[${embeddingVectorSchema.assert(vector).join(",")}]`;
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
		const literal = `[${embeddingVectorSchema.assert(vector).join(",")}]`;
		const scope = options.scope ?? "media";
		return searchVectors(this.database, {
			...options,
			space: "gemma2",
			scope,
			literal,
			model: EMBEDDING_GEMMA_MODEL,
			embeddingVersion: EMBEDDING_GEMMA_VERSION,
			profile: scope === "media" ? {} : this.getRegionVectorProfile(),
		});
	}
}
