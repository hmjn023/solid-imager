import type { MediaDumpItem } from "@solid-imager/core/media";
import { or, and, eq, inArray, ne, sql } from "drizzle-orm";
import {
	archivedRegionKinds,
	archivedRegionSchema,
	regionBoxSchema,
	type ArchivedRegion,
} from "@solid-imager/core/tagging";
import {
	regionMasters,
	invalidateRegionVectors,
	regionDetectionKey,
	normalizeRegionBox,
	type DrizzleExecutor,
} from "@solid-imager/db";
import {
	authors,
	collections,
	users,
	mediaRegions as regions,
	regionReviews,
	medias,
	regionLinks as links,
} from "@solid-imager/db/schema";
import { db } from "../db";
import { regionBackupSource, regionSource } from "./region-source";
type Executor = Pick<
	DrizzleExecutor,
	"select" | "insert" | "delete" | "update"
>;
export function originalBox(key: string | null) {
	if (!key?.startsWith("[")) return null;
	const parsed: unknown = JSON.parse(key);
	return Array.isArray(parsed) ? regionBoxSchema.assert(parsed[4]) : null;
}
type RegionArchive = Pick<MediaDumpItem, "regions" | "regionReview">;
export async function exportRegions(mediaIds: string[]) {
	const result = new Map<string, RegionArchive>();
	if (!mediaIds.length) return result;
	const reviews = await db
		.select({
			mediaId: regionReviews.mediaId,
			sourceRevision: regionReviews.sourceRevision,
			reviewed: regionReviews.reviewed,
		})
		.from(regionReviews)
		.innerJoin(
			medias,
			and(
				eq(regionReviews.mediaId, medias.id),
				eq(regionReviews.sourceModifiedAt, medias.modifiedAt),
			),
		)
		.where(inArray(regionReviews.mediaId, mediaIds));
	const sources = new Map<
		string,
		Awaited<ReturnType<typeof regionBackupSource>>
	>();
	async function original(mediaId: string) {
		if (!sources.has(mediaId))
			sources.set(mediaId, await regionBackupSource(mediaId));
		return sources.get(mediaId);
	}
	for (const review of reviews) {
		const source = await original(review.mediaId);
		if (source?.revision === review.sourceRevision)
			result.set(review.mediaId, {
				regionReview: {
					originalDigest: source.digest,
					reviewed: review.reviewed,
				},
			});
	}
	const rows = await db
		.select()
		.from(regions)
		.where(and(inArray(regions.mediaId, mediaIds), ne(regions.kind, "full")));
	if (!rows.length) return result;
	const targets = new Map<string, ArchivedRegion["links"]>();
	for (const kind of archivedRegionKinds) {
		const table = regionMasters[kind];
		const entries = await db
			.select({
				regionId: links.regionId,
				id: table.id,
				name: table.name,
				origin: links.origin,
				confidence: links.confidence,
			})
			.from(links)
			.innerJoin(table, eq(table.id, links[`${kind}Id`]))
			.innerJoin(regions, eq(links.regionId, regions.id))
			.where(inArray(regions.mediaId, mediaIds));
		if (!entries.length) continue;
		const ids = [...new Set(entries.map((entry) => entry.id))];
		const owners = new Map(
			kind === "collection"
				? (
						await db
							.select({
								id: collections.id,
								userId: collections.userId,
								description: collections.description,
							})
							.from(collections)
							.where(inArray(collections.id, ids))
					).map(({ id, ...owner }) => [id, owner] as const)
				: [],
		);
		const accounts = new Map(
			kind === "author"
				? (
						await db.query.authors.findMany({
							where: { id: { in: ids } },
							columns: { id: true },
							with: { accounts: { orderBy: { createdAt: "asc", id: "asc" } } },
						})
					).map((author) => [author.id, author.accounts] as const)
				: [],
		);
		for (const { regionId, ...item } of entries) {
			const list = targets.get(regionId) ?? [];
			list.push({
				...item,
				kind,
				collection: owners.get(item.id),
				accounts: accounts.get(item.id),
			});
			targets.set(regionId, list);
		}
	}
	for (const row of rows) {
		const source = await original(row.mediaId);
		const archive = result.get(row.mediaId) ?? {};
		const list = archive.regions ?? [];
		list.push(
			archivedRegionSchema.assert({
				...row,
				id: row.archiveId ?? row.id,
				label: row.label ?? "",
				sourceWidth: row.sourceWidth ?? 0,
				sourceHeight: row.sourceHeight ?? 0,
				box: { x: row.x, y: row.y, width: row.width, height: row.height },
				originalBox: originalBox(row.detectionKey),
				originalDigest:
					source?.revision === row.sourceRevision ? source.digest : null,
				viewedAt: row.viewedAt?.toISOString() ?? null,
				links: targets.get(row.id) ?? [],
			}),
		);
		result.set(row.mediaId, { ...archive, regions: list });
	}
	return result;
}
async function targetId(
	tx: Executor,
	item: ArchivedRegion["links"][number],
	authorIds: ReadonlyMap<string, string>,
) {
	if (item.kind === "author") {
		const mapped = authorIds.get(item.id);
		if (mapped) return mapped;
		// Without an external identity, two authors with the same name remain distinct.
		await tx
			.insert(authors)
			.values({ id: item.id, name: item.name })
			.onConflictDoNothing();
		return item.id;
	}
	if (item.kind === "collection") {
		const [existing] = await tx
			.select({ userId: collections.userId })
			.from(collections)
			.where(eq(collections.id, item.id));
		const owner = item.collection;
		if (existing)
			return !owner || owner.userId === existing.userId ? item.id : null;
		if (!owner) return null;
		const [user] = await tx
			.select({ id: users.id })
			.from(users)
			.where(eq(users.id, owner.userId));
		if (!user) return null;
		await tx
			.insert(collections)
			.values({ id: item.id, name: item.name, ...owner })
			.onConflictDoNothing();
		const [saved] = await tx
			.select({ userId: collections.userId })
			.from(collections)
			.where(eq(collections.id, item.id));
		return saved?.userId === owner.userId ? item.id : null;
	}
	const master = regionMasters[item.kind];
	await tx.insert(master).values({ name: item.name }).onConflictDoNothing();
	const [target] = await tx
		.select({ id: master.id })
		.from(master)
		.where(eq(master.name, item.name));
	return target.id;
}
export async function restoreRegions(
	tx: Executor,
	mediaId: string,
	{ regions: items = [], regionReview }: RegionArchive,
	tagMap: ReadonlyMap<string, string>,
	authorIds: ReadonlyMap<string, string>,
	warnings: Set<string>,
) {
	if (!items.length && !regionReview) return;
	const source = await regionSource(mediaId, tx);
	const checksum = source.digest;
	if (regionReview?.originalDigest === checksum) {
		const checkpoint = {
			sourceRevision: source.revision,
			sourceModifiedAt: sql`${source.exactModifiedAt}::timestamp`,
			reviewed: regionReview.reviewed,
		};
		await tx
			.insert(regionReviews)
			.values({ mediaId, ...checkpoint })
			.onConflictDoUpdate({ target: regionReviews.mediaId, set: checkpoint });
	}
	for (const item of items) {
		const current =
			item.originalDigest === checksum &&
			source.width === item.sourceWidth &&
			source.height === item.sourceHeight;
		const detectionKey =
			current && item.originalBox && item.detector && item.detectorVersion
				? regionDetectionKey(
						source,
						item.detector,
						item.detectorVersion,
						normalizeRegionBox(item.originalBox),
					)
				: `restore:${mediaId}:${item.id}`;
		const values = {
			archiveId: item.id,
			mediaId,
			kind: item.kind,
			...normalizeRegionBox(item.box),
			state: item.state,
			manualReason: item.manualReason,
			detector: item.detector,
			detectorVersion: item.detectorVersion,
			score: item.score,
			label: item.label,
			description: item.description,
			rating: item.rating,
			favorite: item.favorite,
			viewedAt: item.viewedAt ? new Date(item.viewedAt) : null,
			sourceWidth: item.sourceWidth,
			sourceHeight: item.sourceHeight,
			sourceModifiedAt: sql`${source.exactModifiedAt}::timestamp`,
			sourceRevision: current ? source.revision : null,
			detectionKey,
		};
		const [same] = await tx
			.select({ id: regions.id })
			.from(regions)
			.where(
				and(
					or(eq(regions.id, item.id), eq(regions.archiveId, item.id)),
					eq(regions.mediaId, mediaId),
					ne(regions.kind, "full"),
				),
			);
		if (same && current && item.originalBox) {
			// Redetection may have recreated the candidate while the archived row was stale.
			// Only discard an untouched candidate. Retain any independently edited region.
			const collision = and(
				eq(regions.mediaId, mediaId),
				eq(regions.detectionKey, detectionKey),
				ne(regions.id, same.id),
			);
			await tx.delete(regions).where(
				and(
					collision,
					eq(regions.state, "candidate"),
					eq(regions.revision, 1),
					sql`${regions.archiveId} is null and ${regions.viewedAt} is null
					and not exists (select 1 from ${links} where ${links.regionId} = ${regions.id})`,
				),
			);
			await tx.update(regions).set({ detectionKey: null }).where(collision);
		}
		const [saved] = same
			? await tx
					.update(regions)
					.set({
						...values,
						revision: sql`${regions.revision}+1`,
						updatedAt: new Date(),
					})
					.where(eq(regions.id, same.id))
					.returning({ id: regions.id })
			: await tx
					.insert(regions)
					.values(values)
					.onConflictDoUpdate({
						target: regions.detectionKey,
						set: {
							...values,
							revision: sql`${regions.revision}+1`,
							updatedAt: new Date(),
						},
					})
					.returning({ id: regions.id });
		await invalidateRegionVectors(tx, saved.id);
		await tx.delete(links).where(eq(links.regionId, saved.id));
		// Merged tag names may resolve to a single target. Keep explicit user choices ahead of predictions.
		const rank = { manual: 0, rejected: 1, ai: 2 };
		const seen = new Set<string>();
		for (const itemLink of [...item.links].sort(
			(a, b) => rank[a.origin] - rank[b.origin],
		)) {
			const id =
				itemLink.kind === "tag"
					? tagMap.get(itemLink.name)
					: await targetId(tx, itemLink, authorIds);
			if (!id && itemLink.kind === "collection") {
				warnings.add(
					`Unresolved region collection ${itemLink.id}. Restore its owner or original collection and replay the archive.`,
				);
				continue;
			}
			if (!id) throw new Error("Missing restored region tag");
			const key = itemLink.kind + ":" + id;
			if (seen.has(key)) continue;
			seen.add(key);
			await tx.insert(links).values({
				regionId: saved.id,
				[`${itemLink.kind}Id`]: id,
				origin: itemLink.origin,
				confidence: itemLink.confidence,
			});
		}
	}
}
