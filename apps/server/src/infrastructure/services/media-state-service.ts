import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type {
	ProcessingList,
	ProcessingPage,
	MediaTaskKind,
	ProcessingTarget,
} from "@solid-imager/core/processing";
import {
	mediaProcessingStatusSchema,
	processingTargetSchema,
} from "@solid-imager/core/processing";
import {
	mediaProcessingStates as states,
	regionProcessingStates as regions,
	medias,
	mediaSources,
	mediaTags,
	mediaRegions,
	ccipEmbeddings,
	mediaGenerationInfo,
} from "@solid-imager/db/schema";
import type { DrizzleExecutor } from "@solid-imager/db";
import { getExecutor } from "../db/executor";
import { MediaProcessingRepository as repo } from "../db/repositories";
import { services } from "../service-registry";
import { mediaTask } from "../jobs/media-tasks";

export async function processingSummary() {
	const db = getExecutor();
	async function counts(table: typeof states | typeof regions) {
		const [row] = await db
			.select({
				failed: sql<number>`count(*) filter (where ${table.status} = 'failed')::int`,
				unverified: sql<number>`count(*) filter (where ${table.status} = 'unverified')::int`,
			})
			.from(table)
			.where(inArray(table.status, ["failed", "unverified"]));
		return row;
	}
	const [media, regionCounts] = await Promise.all([
		counts(states),
		counts(regions),
	]);
	return { media, regions: regionCounts };
}

export async function listProcessing(
	input: ProcessingList,
): Promise<ProcessingPage> {
	const rows = input.regions
		? await getExecutor()
				.select({
					mediaId: mediaRegions.mediaId,
					regionId: regions.regionId,
					kind: regions.taskKind,
					status: regions.status,
					revision: regions.requestedRevision,
					fileName: medias.fileName,
					attemptCount: regions.attemptCount,
					updatedAt: regions.updatedAt,
					ticketId: sql<null>`null`,
					availableAt: regions.availableAt,
					error: regions.lastError,
				})
				.from(regions)
				.innerJoin(mediaRegions, eq(regions.regionId, mediaRegions.id))
				.innerJoin(medias, eq(mediaRegions.mediaId, medias.id))
				.where(
					and(
						input.mediaId ? eq(mediaRegions.mediaId, input.mediaId) : undefined,
						input.kind ? eq(regions.taskKind, input.kind) : undefined,
						input.status ? eq(regions.status, input.status) : undefined,
					),
				)
				.orderBy(
					desc(regions.updatedAt),
					desc(regions.regionId),
					desc(regions.taskKind),
				)
				.limit(26)
				.offset(input.offset)
		: await getExecutor()
				.select({
					mediaId: states.mediaId,
					kind: states.taskKind,
					status: states.status,
					revision: states.requestedRevision,
					fileName: medias.fileName,
					attemptCount: states.attemptCount,
					updatedAt: states.updatedAt,
					ticketId: states.ticketId,
					availableAt: states.availableAt,
					error: states.lastError,
				})
				.from(states)
				.innerJoin(medias, eq(states.mediaId, medias.id))
				.where(
					and(
						input.mediaId ? eq(states.mediaId, input.mediaId) : undefined,
						input.kind ? eq(states.taskKind, input.kind) : undefined,
						input.status ? eq(states.status, input.status) : undefined,
					),
				)
				.orderBy(
					desc(states.updatedAt),
					desc(states.mediaId),
					desc(states.taskKind),
				)
				.limit(26)
				.offset(input.offset);
	return {
		hasMore: rows.length > 25,
		items: rows.slice(0, 25).map(({ error, status, ...row }) => ({
			...row,
			...processingTargetSchema.assert(row),
			status: mediaProcessingStatusSchema.assert(status),
			failure: !error
				? null
				: error === "Cancelled"
					? "cancelled"
					: /expired|lease|attempt ended/i.test(error)
						? "expired"
						: /changed|superseded/i.test(error)
							? "changed"
							: "processing",
		})),
	};
}

export async function retryProcessing(input: ProcessingTarget) {
	if (input.regionId) {
		if (input.kind !== "ccip" && input.kind !== "gemma2") return false;
		const { retryRegionVector } = await import("../jobs/region-vectors");
		return retryRegionVector(
			input.mediaId,
			input.regionId,
			input.kind,
			input.revision,
		);
	}
	if (input.kind === "gemma2") return false;
	const kind = input.kind;
	const db = getExecutor();
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select({ status: states.status })
			.from(states)
			.where(
				and(
					eq(states.mediaId, input.mediaId),
					eq(states.taskKind, kind),
					eq(states.requestedRevision, input.revision),
					sql`${states.ticketId} is null`,
					inArray(states.status, ["failed", "unverified"]),
				),
			);
		if (!row) return false;
		const task = mediaTask(kind, services.getConfigService().getConfig());
		// Match the source -> media -> state lock order used by processing and cascade deletion.
		const [source] = await tx
			.select({ id: mediaSources.id })
			.from(mediaSources)
			.where(
				sql`${mediaSources.id}=(select ${medias.mediaSourceId} from ${medias} where ${medias.id}=${input.mediaId})`,
			)
			.for("share");
		if (!source) return false;
		const [media] = await tx
			.select({ id: medias.id })
			.from(medias)
			.where(
				and(eq(medias.id, input.mediaId), eq(medias.mediaSourceId, source.id)),
			)
			.for("update");
		if (!media) return false;
		const [current] = await tx
			.select({
				revision: states.requestedRevision,
				status: states.status,
				ticket: states.ticketId,
			})
			.from(states)
			.where(and(eq(states.mediaId, input.mediaId), eq(states.taskKind, kind)))
			.for("update");
		if (
			!current ||
			current.revision !== input.revision ||
			current.ticket ||
			current.status !== row.status
		)
			return false;
		const state = await repo.request(input.mediaId, task, tx);
		if (state.status === "pending") return true;
		const [updated] = await tx
			.update(states)
			.set({
				status: "pending",
				lastError: null,
				attemptCount: 0,
				availableAt: sql`clock_timestamp()`,
				updatedAt: sql`clock_timestamp()`,
			})
			.where(
				and(
					eq(states.mediaId, input.mediaId),
					eq(states.taskKind, kind),
					eq(states.status, "failed"),
					eq(states.requestedRevision, input.revision),
				),
			)
			.returning({ id: states.mediaId });
		return !!updated;
	});
}

// Old outputs have no complete settings snapshot. Inventory them without certifying or executing them.
export async function backfillMediaPage(
	ids: string[],
	hasThumbnail: (id: string) => boolean,
	context = {
		db: getExecutor(),
		config: services.getConfigService().getConfig(),
		repo,
	},
) {
	if (!ids.length) return;
	const { db, config, repo: inventory } = context;
	const executor: DrizzleExecutor = db;
	const rows = await executor
		.select({
			id: medias.id,
			metadata: sql<boolean>`exists(select 1 from ${mediaGenerationInfo} where ${mediaGenerationInfo.mediaId}=${medias.id})`,
			tagging: sql<boolean>`exists(select 1 from ${mediaTags} where ${mediaTags.mediaId}=${medias.id} and ${mediaTags.source}='AI')`,
			ccip: sql<boolean>`exists(select 1 from ${mediaRegions} r join ${ccipEmbeddings} e on e.region_id=r.id where r.media_id=${medias}.id and r.kind='full')`,
		})
		.from(medias)
		.where(inArray(medias.id, ids))
		.orderBy(medias.id);
	const known = new Set(
		(
			await executor
				.select({ id: states.mediaId, kind: states.taskKind })
				.from(states)
				.where(inArray(states.mediaId, ids))
		).map((row) => row.id + row.kind),
	);
	const kinds: MediaTaskKind[] = ["metadata", "thumbnail", "tagging", "ccip"];
	for (let n = 0; n < rows.length; n += 50) {
		const page = rows
			.slice(n, n + 50)
			.flatMap((row) =>
				kinds
					.filter(
						(kind) =>
							!known.has(row.id + kind) &&
							(kind === "thumbnail" ? hasThumbnail(row.id) : row[kind]),
					)
					.map((kind) => ({ id: row.id, kind })),
			);
		if (page.length)
			await db.transaction(async (tx) => {
				await inventory.backfill(
					page.map(({ id, kind }) => ({
						mediaId: id,
						task: mediaTask(kind, config),
					})),
					tx,
				);
			});
	}
}
