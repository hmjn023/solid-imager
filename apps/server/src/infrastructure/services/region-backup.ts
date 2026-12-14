import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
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
	mediaRegions as regions,
	regionLinks as links,
} from "@solid-imager/db/schema";
import { db } from "~/infrastructure/db";
import { regionBackupSource, regionSource } from "./region-source";
type Executor = Pick<
	DrizzleExecutor,
	"select" | "insert" | "delete" | "update"
>;
async function digest(path: string) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path)) {
		if (!Buffer.isBuffer(chunk)) throw new Error("Invalid image stream");
		hash.update(chunk);
	}
	return hash.digest("hex");
}
function originalBox(key: string | null) {
	if (!key?.startsWith("[")) return null;
	const parsed: unknown = JSON.parse(key);
	return Array.isArray(parsed) ? regionBoxSchema.parse(parsed[4]) : null;
}
export async function exportRegions(mediaIds: string[]) {
	const result = new Map<string, ArchivedRegion[]>();
	if (!mediaIds.length) return result;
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
		for (const { regionId, ...item } of entries) {
			const list = targets.get(regionId) ?? [];
			list.push({ ...item, kind });
			targets.set(regionId, list);
		}
	}
	const sources = new Map<
		string,
		{ revision: string | null; digest: string | null }
	>();
	for (const row of rows) {
		let source = sources.get(row.mediaId);
		if (!source) {
			const s = await regionBackupSource(row.mediaId);
			source = {
				revision: s?.revision ?? null,
				digest: s ? await digest(s.fullPath).catch(() => null) : null,
			};
			sources.set(row.mediaId, source);
		}
		const list = result.get(row.mediaId) ?? [];
		list.push(
			archivedRegionSchema.parse({
				...row,
				id: row.archiveId ?? row.id,
				label: row.label ?? "",
				sourceWidth: row.sourceWidth ?? 0,
				sourceHeight: row.sourceHeight ?? 0,
				box: { x: row.x, y: row.y, width: row.width, height: row.height },
				originalBox: originalBox(row.detectionKey),
				originalDigest:
					source.revision === row.sourceRevision ? source.digest : null,
				viewedAt: row.viewedAt?.toISOString() ?? null,
				links: targets.get(row.id) ?? [],
			}),
		);
		result.set(row.mediaId, list);
	}
	return result;
}
async function targetId(tx: Executor, item: ArchivedRegion["links"][number]) {
	const table = regionMasters[item.kind];
	// Collection ownership and author identities cannot be inferred from display names.
	if (item.kind === "collection" || item.kind === "author") {
		const [match] = await tx
			.select({ id: table.id })
			.from(table)
			.where(eq(table.id, item.id));
		if (!match) throw new Error(`Missing region ${item.kind}: ${item.name}`);
		return match.id;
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
	items: ArchivedRegion[],
	tagMap: ReadonlyMap<string, string>,
) {
	if (!items.length) return;
	const source = await regionSource(mediaId, tx);
	const checksum = await digest(source.fullPath);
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
					: await targetId(tx, itemLink);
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
