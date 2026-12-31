import { type } from "arktype";
import { thumbnailSizeSchema } from "@solid-imager/core/thumbnails";
import {
	activeRuns as runs,
	lockBatchAdmissions,
	savedCcipChunk,
} from "@solid-imager/db";
import { isRecord } from "@solid-imager/core/utils";
import {
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
} from "@solid-imager/core/search";
import {
	bindJsonb,
	createFixedMediaBatch,
	vectorStamp,
} from "@solid-imager/db";
import type { ThumbnailSize } from "@solid-imager/core/thumbnails";
import {
	CCIP_EMBEDDING_VERSION,
	CCIP_MODEL,
} from "@solid-imager/application/ccip";
import type { DrizzleExecutor } from "@solid-imager/db";
import {
	and,
	eq,
	inArray,
	notExists,
	sql,
	asc,
	gt,
	isNull,
	or,
} from "drizzle-orm";
import {
	imageEmbeddings,
	ccipEmbeddings,
	mediaCharacters,
	mediaIps,
	mediaRegions,
	mediaSources,
	medias,
	mediaTags,
} from "../db/schema";

type ScanInput = { mediaSourceId?: string; force?: boolean };

/** Counts local images/videos without AI tags, characters, or IPs; force includes tagged media. */
function selectTaggingTargets(database: DrizzleExecutor, input: ScanInput) {
	return database
		.select({
			id: medias.id,
			source: medias.mediaSourceId,
			label: medias.fileName,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.where(
			and(
				inArray(medias.mediaType, ["image", "video"]),
				eq(mediaSources.type, "local"),
				input.mediaSourceId
					? eq(medias.mediaSourceId, input.mediaSourceId)
					: undefined,
				input.force
					? undefined
					: and(
							...[mediaTags, mediaCharacters, mediaIps].map((table) =>
								notExists(
									database
										.select({ exists: sql`1` })
										.from(table)
										.where(
											and(eq(table.mediaId, medias.id), eq(table.source, "AI")),
										),
								),
							),
						),
			),
		);
}
export async function countTaggingTargets(
	database: DrizzleExecutor,
	input: ScanInput,
): Promise<number> {
	const [row] = await database
		.select({ count: sql<number>`count(*)` })
		.from(selectTaggingTargets(database, input).as("targets"));
	return Number(row?.count ?? 0);
}

/** Counts local images/videos lacking a current full-media CCIP embedding; force includes existing embeddings. */
function selectCcipTargets(database: DrizzleExecutor, input: ScanInput) {
	return database
		.select({
			id: medias.id,
			source: medias.mediaSourceId,
			label: medias.fileName,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.where(
			and(
				inArray(medias.mediaType, ["image", "video"]),
				eq(mediaSources.type, "local"),
				input.mediaSourceId
					? eq(medias.mediaSourceId, input.mediaSourceId)
					: undefined,
				input.force
					? undefined
					: notExists(
							database
								.select({ exists: sql`1` })
								.from(mediaRegions)
								.innerJoin(
									ccipEmbeddings,
									eq(ccipEmbeddings.regionId, mediaRegions.id),
								)
								.where(
									and(
										eq(mediaRegions.mediaId, medias.id),
										eq(mediaRegions.kind, "full"),
										eq(ccipEmbeddings.model, CCIP_MODEL),
										eq(ccipEmbeddings.embeddingVersion, CCIP_EMBEDDING_VERSION),
										// Match the previous JS Date.getTime() comparison precision.
										sql`date_trunc('milliseconds', ${ccipEmbeddings.mediaModifiedAt}) = date_trunc('milliseconds', ${medias.modifiedAt})`,
									),
								),
						),
			),
		);
}
export async function countCcipTargets(
	database: DrizzleExecutor,
	input: ScanInput,
): Promise<number> {
	const [row] = await database
		.select({ count: sql<number>`count(*)` })
		.from(selectCcipTargets(database, input).as("targets"));
	return Number(row?.count ?? 0);
}

export function selectEmbeddingTargets(
	database: DrizzleExecutor,
	input: ScanInput,
	cursor?: string,
) {
	return database
		.select({
			id: medias.id,
			stamp: vectorStamp.as("vector_stamp"),
			mediaSourceId: medias.mediaSourceId,
			fileName: medias.fileName,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.leftJoin(
			imageEmbeddings,
			and(
				eq(imageEmbeddings.mediaId, medias.id),
				eq(imageEmbeddings.model, EMBEDDING_GEMMA_MODEL),
				eq(imageEmbeddings.version, EMBEDDING_GEMMA_VERSION),
			),
		)
		.where(
			and(
				inArray(medias.mediaType, ["image", "video"]),
				eq(mediaSources.type, "local"),
				input.mediaSourceId
					? eq(medias.mediaSourceId, input.mediaSourceId)
					: undefined,
				cursor ? gt(medias.id, cursor) : undefined,
				input.force
					? undefined
					: or(
							isNull(imageEmbeddings.id),
							sql`${imageEmbeddings.mediaModifiedAt} <> date_trunc('milliseconds', ${medias.modifiedAt})`,
						),
			),
		)
		.orderBy(asc(medias.id));
}

type FixedInput =
	| {
			kind: "tagging" | "ccip" | "embedding";
			mediaSourceId?: string;
			force?: boolean;
	  }
	| {
			kind: "thumbnail";
			mediaSourceId: string;
			ids: string[];
			size: ThumbnailSize;
	  };
// Keep the selection and work in one snapshot. A retry only reopens existing items.
export async function queueFixedBatch(
	database: DrizzleExecutor,
	input: FixedInput,
) {
	return database.transaction(async (tx) => {
		const matches =
			input.kind === "thumbnail"
				? tx
						.select({
							id: medias.id,
							source: medias.mediaSourceId,
							label: medias.fileName,
						})
						.from(medias)
						.where(
							and(
								eq(medias.mediaSourceId, input.mediaSourceId),
								sql`${medias.id} in (select jsonb_array_elements_text(${bindJsonb(input.ids)})::uuid)`,
							),
						)
				: input.kind === "ccip"
					? selectCcipTargets(tx, input)
					: input.kind === "embedding"
						? selectEmbeddingTargets(tx, input)
						: selectTaggingTargets(tx, input);
		return createFixedMediaBatch(tx, input, matches);
	});
}

class InvalidBatch extends Error {}
const count = "0 <= number.integer <= 9007199254740991 = 0";
const savedOptions = type({
	"mediaSourceId?": "string.uuid",
	"force?": "boolean",
	"size?": thumbnailSizeSchema,
	"cursor?": "string.uuid",
	processed: count,
	failed: count,
});
const savedWork = type({
	"mediaId?": "string.uuid",
	"mediaIds?": "string.uuid[]",
	"batchOutcome?": type({ processed: count, failed: count }),
});
function decode(value: unknown) {
	let data: unknown = value ?? {};
	if (typeof data === "string") {
		try {
			data = JSON.parse(data);
		} catch {
			throw new InvalidBatch("Malformed batch data");
		}
	}
	if (!isRecord(data)) throw new InvalidBatch("Invalid saved batch data");
	return data;
}

const awaitingMigration = sql`(
 ((active_runs.type='extract_embedding_batch' or ${savedCcipChunk()}) and active_runs.status='pending')
 or (active_runs.type in ('bulk_tagging_parent','batch_ccip_parent','thumbnail_generation_parent')
 and active_runs.status in ('pending','in_progress') and active_runs.payload->>'itemized' is distinct from 'true')
)`;

// The parent lock serializes upgrades across hosts. Never rewrite a live attempt.
// Recovery calls this again after expired leases have returned to pending.
export async function migrateSavedBatches(database: DrizzleExecutor) {
	const candidates = await database
		.select({ id: runs.id })
		.from(runs)
		.where(awaitingMigration);
	for (const { id } of candidates)
		await database.transaction(async (tx) => {
			await lockBatchAdmissions(tx, id, true);
			const [parent] = await tx
				.select()
				.from(runs)
				.where(and(eq(runs.id, id), awaitingMigration))
				.for("update");
			if (!parent) return;
			const children = await tx
				.select()
				.from(runs)
				.where(eq(runs.parentId, id))
				.orderBy(runs.id)
				.for("update");
			if (children.some((child) => child.status === "in_progress")) return;
			try {
				await tx.transaction(async (nested) =>
					migrateBatch(nested, parent, children),
				);
			} catch (error) {
				if (!(error instanceof InvalidBatch)) throw error;
				// A malformed checkpoint cannot be safely replayed. Leave the original data available for diagnosis.
				await tx
					.update(runs)
					.set({
						status: "failed",
						error: error.message,
						finishedAt: new Date(),
					})
					.where(
						or(
							eq(runs.id, id),
							and(eq(runs.parentId, id), eq(runs.status, "pending")),
						),
					);
			}
		});
}
type StoredRun = typeof runs.$inferSelect;
async function migrateBatch(
	tx: DrizzleExecutor,
	parent: StoredRun,
	children: StoredRun[],
) {
	const { id } = parent;
	const data = decode(parent.payload);
	if (
		data.itemized === true &&
		parent.type !== "extract_ccip_vector" &&
		parent.type !== "extract_embedding_batch"
	) {
		await tx.update(runs).set({ payload: data }).where(eq(runs.id, id));
		return;
	}

	const options = savedOptions(data);
	if (options instanceof type.errors)
		throw new InvalidBatch("Invalid saved batch options");
	if (parent.type === "extract_embedding_batch") {
		if (
			children.length ||
			parent.parentId ||
			(!options.cursor && (options.processed || options.failed))
		)
			throw new InvalidBatch("Invalid saved embedding cursor");
		const input = {
			kind: "embedding" as const,
			force: options.force,
			mediaSourceId: options.mediaSourceId ?? parent.mediaSourceId ?? undefined,
		};
		// Type determines the physical partition. Replace the record within the transaction, retaining its public ID.
		await tx.delete(runs).where(eq(runs.id, id));
		await tx.insert(runs).values({
			...parent,
			type: "batch_embedding_parent",
			status: "in_progress",
			claimToken: null,
			leaseExpiresAt: null,
		});
		const { cursor, processed, failed } = options;
		await createFixedMediaBatch(
			tx,
			input,
			selectEmbeddingTargets(tx, input, cursor),
			{ id, excluded: [], checkpoint: { processed, failed, cursor } },
		);
		return;
	}
	if (parent.type === "extract_ccip_vector") {
		if (
			children.length ||
			!parent.mediaSourceId ||
			data.mediaId !== undefined ||
			!Array.isArray(data.mediaIds) ||
			!data.mediaIds.length
		)
			throw new InvalidBatch("Invalid saved CCIP request");
		await tx.delete(runs).where(eq(runs.id, id));
		await tx.insert(runs).values({
			...parent,
			type: "batch_ccip_parent",
			status: "in_progress",
			payload: {},
			claimToken: null,
			leaseExpiresAt: null,
		});
		const [chunk] = await tx
			.insert(runs)
			.values({ ...parent, id: undefined, parentId: id })
			.returning();
		children.push(chunk);
	}
	const kind =
		parent.type === "batch_ccip_parent" || parent.type === "extract_ccip_vector"
			? "ccip"
			: parent.type === "bulk_tagging_parent"
				? "tagging"
				: "thumbnail";
	const dispatch = children.find(
		(c) =>
			c.type === "bulk_tagging_dispatch" || c.type === "batch_ccip_dispatch",
	);
	const scan = savedOptions(decode(dispatch?.payload));
	if (scan instanceof type.errors)
		throw new InvalidBatch("Invalid saved batch scope");
	if (
		dispatch &&
		dispatch.status !== "pending" &&
		dispatch.status !== "completed"
	)
		throw new InvalidBatch("Incomplete saved batch dispatch");
	const source =
		scan.mediaSourceId ?? parent.mediaSourceId ?? options.mediaSourceId;
	const force = scan.force ?? options.force;
	const seen = new Set<string>();
	const receipts: StoredRun[] = [];
	const checkpoint = { processed: 0, failed: 0, receipts };
	// Prefer a committed outcome over an overlapping pending page.
	children.sort(
		(a, b) => Number(a.status === "pending") - Number(b.status === "pending"),
	);
	for (const child of children) {
		if (child === dispatch) {
			await tx.delete(runs).where(eq(runs.id, child.id));
			continue;
		}
		const payload = decode(child.payload ?? child.result);
		const saved = savedWork(payload);
		if (saved instanceof type.errors)
			throw new InvalidBatch("Invalid saved item");
		const { mediaId, mediaIds, batchOutcome } = saved;
		const ids = mediaIds ?? (mediaId ? [mediaId] : []);
		if (!ids.length) throw new InvalidBatch("Missing saved batch media");
		// A closed chunk only records counts. Preserve the receipt without assigning
		// arbitrary successes or failures to individual images.
		if (ids.some((target) => seen.has(target)) && child.status !== "pending")
			throw new InvalidBatch("Overlapping closed items");
		if (
			batchOutcome &&
			batchOutcome.processed + batchOutcome.failed !== ids.length
		)
			throw new InvalidBatch("Invalid saved item counts");
		if (child.status === "pending" && batchOutcome) {
			child.status = batchOutcome.failed ? "failed" : "completed";
			child.finishedAt = child.updatedAt;
		}
		if (ids.length > 1 && child.status !== "pending") {
			const processed =
				batchOutcome?.processed ??
				(child.status === "completed" ? ids.length : 0);
			const failed = batchOutcome?.failed ?? ids.length - processed;

			checkpoint.processed += processed;
			checkpoint.failed += failed;
			for (const target of ids) seen.add(target);
			receipts.push(child);
			await tx.delete(runs).where(eq(runs.id, child.id));
			continue;
		}
		let retained = false;
		for (const target of ids) {
			if (seen.has(target)) continue;
			seen.add(target);
			const [media] = await tx
				.select({ label: medias.fileName, source: medias.mediaSourceId })
				.from(medias)
				.where(eq(medias.id, target));
			const mediaSourceId = child.mediaSourceId ?? media?.source ?? source;
			const [item] = await tx
				.insert(runs)
				.values({
					type: "import_batch_target",
					parentId: id,
					mediaSourceId,
					status: child.status === "pending" ? "in_progress" : child.status,
					finishedAt: child.finishedAt,
					cancelledAt: child.cancelledAt,
					payload: { mediaId: target, label: media?.label ?? target },
				})
				.returning({ id: runs.id });
			const work = {
				status: child.status,
				finishedAt: child.finishedAt,
				mediaSourceId,
				parentId: item.id,
				payload: {
					...payload,
					mediaIds: undefined,
					batchOutcome: undefined,
					mediaId: target,
					importTargetId: item.id,
					importBatchId: id,
				},
			};
			if (retained)
				await tx.insert(runs).values({ ...child, id: undefined, ...work });
			else await tx.update(runs).set(work).where(eq(runs.id, child.id));
			retained = true;
		}
		if (!retained) await tx.delete(runs).where(eq(runs.id, child.id));
	}
	const size =
		kind === "thumbnail"
			? thumbnailSizeSchema(
					options.size ?? decode(children[0]?.payload).size ?? 512,
				)
			: 512;
	if (size instanceof type.errors)
		throw new InvalidBatch("Invalid saved thumbnail size");
	const input =
		kind === "thumbnail"
			? ({ kind, mediaSourceId: source, size } as const)
			: ({ kind, mediaSourceId: source, force } as const);
	const matches =
		dispatch?.status !== "pending" || kind === "thumbnail"
			? sql`select id,source_id,file_name from media where false`
			: kind === "ccip"
				? selectCcipTargets(tx, input)
				: selectTaggingTargets(tx, input);
	await createFixedMediaBatch(tx, input, matches, {
		id,
		excluded: [...seen],
		checkpoint,
	});
}
