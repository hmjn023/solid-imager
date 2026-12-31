import {
	and,
	asc,
	eq,
	exists,
	ilike,
	inArray,
	ne,
	sql,
	gte,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
	regionKinds,
	regionSchema,
	type RegionRef,
	type RegionJob,
	type RegionSearch,
	type ApproveRegions,
	type RegionReviewQuery,
	regionReviewBoxSchema,
	type RegionChange,
	type RegionTarget,
	type MediaRegion,
	type TaggingResponse,
	type NapiBBox,
} from "@solid-imager/core/tagging";
import {
	medias,
	mediaSources,
	regionReviews,
	ccipEmbeddings,
	regionImageEmbeddings,
	regionProcessingStates,
	mediaRegions as r,
	regionLinks as l,
	tags,
	characters,
	ips,
	authors,
	categories,
	projects,
	collections,
	mediaTags,
} from "../schema";
import type { DrizzleExecutor } from "../types";

import { ResourceConflictError } from "@solid-imager/core/errors";
import { regionVectorInputSchema } from "@solid-imager/core/processing";
import { requestRegionVector } from "./region-processing";
import { lockTagNames } from "./tag-migration";
import { resolveTagNames } from "./media-tag-edit";
import { resolveTagAssignments } from "./tag-repository";
import { createCharacterRepository } from "./character-repository";
import { createIpRepository } from "./ip-repository";

export const regionMasters = {
	tag: tags,
	character: characters,
	ip: ips,
	author: authors,
	category: categories,
	project: projects,
	collection: collections,
};
type Kind = RegionTarget["kind"];
type Row = typeof r.$inferSelect;
export type RegionSource = {
	mediaId: string;
	modifiedAt: Date;
	exactModifiedAt: string;
	width: number;
	height: number;
	revision: string;
	filePath: string;
	mediaSourceId: string;
};
export async function lockRegionSource(
	tx: DrizzleExecutor,
	source: RegionSource,
) {
	const [media] = await tx
		.select()
		.from(medias)
		.where(
			and(
				eq(medias.id, source.mediaId),
				sql`${medias.modifiedAt}=${source.exactModifiedAt}::timestamp`,
			),
		)
		.for("update");
	if (
		!media ||
		media.modifiedAt.getTime() !== source.modifiedAt.getTime() ||
		media.filePath !== source.filePath ||
		media.mediaSourceId !== source.mediaSourceId
	)
		throw new Error("Source changed");
	return media;
}
// Binary fractions keep the float4 right/bottom edges inside the database constraint.
export function normalizeRegionBox(box: MediaRegion["box"]) {
	const round = (n: number) => Math.round(n * 2 ** 23) / 2 ** 23;
	const x = round(box.x),
		y = round(box.y);
	return {
		x,
		y,
		width: round(Math.min(1, box.x + box.width)) - x,
		height: round(Math.min(1, box.y + box.height)) - y,
	};
}
function fields(s: RegionSource) {
	return {
		mediaId: s.mediaId,
		sourceModifiedAt: sql`${s.exactModifiedAt}::timestamp`,
		sourceWidth: s.width,
		sourceHeight: s.height,
		sourceRevision: s.revision,
	};
}
export function regionDetectionKey(
	s: RegionSource,
	detector: string,
	version: string,
	box: MediaRegion["box"],
) {
	return JSON.stringify([s.mediaId, s.revision, detector, version, box]);
}
export async function recordDetections(
	db: DrizzleExecutor,
	s: RegionSource,
	detections: { bbox: NapiBBox; label: string; score: number }[],
	detector: string,
	detectorVersion: string,
) {
	return db.transaction(async (tx) => {
		await lockRegionSource(tx, s);
		const ids: string[] = [];
		for (const { bbox: b, label, score } of detections) {
			const box = normalizeRegionBox({
				x: b.x1 / s.width,
				y: b.y1 / s.height,
				width: (b.x2 - b.x1) / s.width,
				height: (b.y2 - b.y1) / s.height,
			});
			const detectionKey = regionDetectionKey(
				s,
				detector,
				detectorVersion,
				box,
			);
			const [existing] = await tx
				.select({ id: r.id })
				.from(r)
				.where(eq(r.detectionKey, detectionKey));
			if (existing) {
				ids.push(existing.id);
				continue;
			}
			const [row] = await tx
				.insert(r)
				.values({
					...fields(s),
					...box,
					kind: "person",
					label,
					score,
					detector,
					detectorVersion,
					detectionKey,
				})
				.returning({ id: r.id });
			ids.push(row.id);
		}
		const checkpoint = {
			sourceModifiedAt: sql`${s.exactModifiedAt}::timestamp`,
			sourceRevision: s.revision,
			reviewed: false,
		};
		await tx
			.insert(regionReviews)
			.values({ mediaId: s.mediaId, ...checkpoint })
			.onConflictDoUpdate({ target: regionReviews.mediaId, set: checkpoint });
		return ids;
	});
}
export async function findRegionTargets(
	db: DrizzleExecutor,
	kind: Kind,
	query: string,
) {
	const table = regionMasters[kind];
	const rows = await db
		.select({ id: table.id, name: table.name })
		.from(table)
		.where(ilike(table.name, `%${query}%`))
		.orderBy(table.name, table.id)
		.limit(40);
	return rows.map((row) => ({ ...row, kind }));
}
async function hydrate(db: DrizzleExecutor, rows: Row[], revision?: string) {
	if (!rows.length) return [];
	const links = new Map<string, MediaRegion["links"]>();
	const ids = rows.map((row) => row.id);
	for (const kind of regionKinds) {
		const table = regionMasters[kind];
		const items = await db
			.select({
				regionId: l.regionId,
				id: table.id,
				name: table.name,
				origin: l.origin,
				confidence: l.confidence,
			})
			.from(l)
			.innerJoin(table, eq(table.id, l[`${kind}Id`]))
			.where(and(inArray(l.regionId, ids), ne(l.origin, "rejected")))
			.orderBy(table.name);
		for (const { regionId, origin, ...item } of items) {
			if (origin === "rejected") continue;
			const list = links.get(regionId) ?? [];
			list.push({ ...item, origin, kind });
			links.set(regionId, list);
		}
	}
	return rows.map((row) =>
		regionSchema.assert({
			...row,
			label: row.label ?? "",
			box: { x: row.x, y: row.y, width: row.width, height: row.height },
			sourceWidth: row.sourceWidth ?? 0,
			sourceHeight: row.sourceHeight ?? 0,
			viewedAt: row.viewedAt?.toISOString() ?? null,
			stale: revision !== undefined && revision !== row.sourceRevision,
			links: links.get(row.id) ?? [],
		}),
	);
}
export async function listRegions(db: DrizzleExecutor, s: RegionSource) {
	return hydrate(
		db,
		await db
			.select()
			.from(r)
			.where(and(eq(r.mediaId, s.mediaId), ne(r.kind, "full")))
			.orderBy(r.createdAt, r.id),
		s.revision,
	);
}
export async function searchRegions(
	db: DrizzleExecutor,
	input: RegionSearch,
	currentRevision: (mediaId: string) => Promise<string | null>,
) {
	const other = alias(r, "other_region");
	const filters = input.targets.map(({ kind, id }) =>
		exists(
			db
				.select({ id: l.id })
				.from(l)
				.innerJoin(other, eq(l.regionId, other.id))
				.where(
					and(
						eq(l[`${kind}Id`], id),
						ne(l.origin, "rejected"),
						eq(other.state, "registered"),
						ne(other.kind, "full"),
						eq(other.sourceRevision, r.sourceRevision),
						input.sameRegion
							? eq(other.id, r.id)
							: eq(other.mediaId, r.mediaId),
					),
				),
		),
	);
	const page = (offset: number) =>
		db
			.select({ region: r, mediaSourceId: medias.mediaSourceId })
			.from(r)
			.innerJoin(medias, eq(r.mediaId, medias.id))
			.where(
				and(
					ne(r.kind, "full"),
					eq(r.state, "registered"),
					sql`${r.sourceRevision} IS NOT NULL`,
					sql`${medias.modifiedAt}=${r.sourceModifiedAt}`,
					gte(r.rating, input.rating),
					input.favorite ? eq(r.favorite, true) : undefined,
					...filters,
				),
			)
			.orderBy(asc(r.mediaId), asc(r.id))
			.limit(24)
			.offset(offset);
	// Stale rows must not count towards either the requested offset or the page size.
	const rows: Awaited<ReturnType<typeof page>> = [];
	const limit = input.limit ?? 24;
	let groupedId: string | undefined;
	let skip = input.offset;
	let lastId: string | undefined;
	let revision: string | null = null;
	for (let offset = 0; rows.length < limit; offset += 24) {
		const batch = await page(offset);
		for (const entry of batch) {
			if (entry.region.mediaId !== lastId) {
				lastId = entry.region.mediaId;
				revision = await currentRevision(lastId);
			}
			if (!revision || revision !== entry.region.sourceRevision) continue;
			// Rows are ordered by media ID. Count only the first current match, even
			// when the rest of that image's regions span multiple database batches.
			if (input.groupByMedia) {
				if (groupedId === entry.region.mediaId) continue;
				groupedId = entry.region.mediaId;
			}
			if (skip > 0) {
				skip--;
				continue;
			}
			rows.push(entry);
			if (rows.length === limit) break;
		}
		if (batch.length < 24) break;
	}

	const hydrated = await hydrate(
		db,
		rows.map((row) => row.region),
	);
	return hydrated.map((row, index) => ({
		...row,
		mediaSourceId: rows[index].mediaSourceId,
	}));
}
// Unlike an editor revision, the input to inference survives non-pixel edits.
export function regionCropKey(row: Row) {
	return JSON.stringify([
		row.sourceRevision,
		row.x,
		row.y,
		row.width,
		row.height,
	]);
}
export async function assertRegion(
	tx: DrizzleExecutor,
	s: RegionSource,
	ref: RegionRef & Pick<RegionJob, "cropKey">,
	mode: "current" | "delete" = "current",
) {
	const [row] = await tx
		.select()
		.from(r)
		.where(
			and(
				eq(r.mediaId, s.mediaId),
				eq(r.id, ref.id),
				ref.cropKey === undefined ? eq(r.revision, ref.revision) : undefined,
				ne(r.kind, "full"),
			),
		);
	if (
		!row ||
		(mode !== "delete" && row.sourceRevision !== s.revision) ||
		(ref.cropKey !== undefined &&
			(row.state !== "registered" || regionCropKey(row) !== ref.cropKey))
	)
		throw new Error("Stale region");
	return row;
}
async function applyTags(
	tx: DrizzleExecutor,
	regionId: string,
	result: TaggingResponse,
) {
	const assignments = await resolveTagAssignments(
		tx,
		Object.entries(result.general).map(([name, confidence]) => ({
			name,
			confidence,
			type: "positive",
			attribute: result.attributes[name],
		})),
		"AI",
	);
	await tx.delete(l).where(and(eq(l.regionId, regionId), eq(l.origin, "ai")));
	const works = await createIpRepository(() => tx).findOrCreateBulk(
		result.ips,
		"AI",
	);
	const workIds = new Map(works.map((work) => [work.name, work.id]));
	const people = await createCharacterRepository(() => tx).findOrCreateBulk(
		Object.keys(result.character).map((name) => ({
			name,
			ipIds: (result.ips_mapping[name] ?? []).flatMap(
				(work) => workIds.get(work) ?? [],
			),
		})),
		"AI",
	);
	const links: (typeof l.$inferInsert)[] = [
		...assignments.map(({ tagId, confidence }) => ({ tagId, confidence })),
		...works.map((work) => ({ ipId: work.id })),
		...people.map((person) => ({
			characterId: person.id,
			confidence: result.character[person.name],
		})),
	].map((item) => ({ ...item, regionId, origin: "ai" as const }));
	if (links.length) await tx.insert(l).values(links).onConflictDoNothing();
}
export async function invalidateRegionVectors(
	tx: Pick<DrizzleExecutor, "delete">,
	regionId: string,
) {
	await tx
		.delete(regionProcessingStates)
		.where(eq(regionProcessingStates.regionId, regionId));
	await tx.delete(ccipEmbeddings).where(eq(ccipEmbeddings.regionId, regionId));
	await tx
		.delete(regionImageEmbeddings)
		.where(eq(regionImageEmbeddings.regionId, regionId));
}
export async function changeRegion(
	db: DrizzleExecutor,
	s: RegionSource,
	input: RegionChange,
	result?: TaggingResponse,
) {
	return db.transaction(async (tx) => {
		// Resolve promotions and tag edits against the same dictionary snapshot as their source links.
		if (input.action === "promote") await lockTagNames(tx, true);
		if (input.action === "tags") await lockTagNames(tx, false);
		await lockRegionSource(tx, s);
		if (
			"box" in input &&
			(input.box.width * s.width < 1 || input.box.height * s.height < 1)
		)
			throw new Error("Region must be at least one pixel");
		if (input.action === "add") {
			await tx.insert(r).values({
				...fields(s),
				...normalizeRegionBox(input.box),
				kind: "manual",
				state: "registered",
				manualReason: input.reason,
			});
		} else {
			const row = await assertRegion(
				tx,
				s,
				input,
				input.action === "delete" ? "delete" : "current",
			);
			const match = eq(r.id, row.id);
			const patch: Partial<typeof r.$inferInsert> = {
				revision: row.revision + 1,
				updatedAt: new Date(),
			};
			switch (input.action) {
				case "edit":
					await invalidateRegionVectors(tx, row.id);
					Object.assign(patch, normalizeRegionBox(input.box), {
						manualReason: input.reason,
					});
					await tx
						.delete(l)
						.where(and(eq(l.regionId, row.id), eq(l.origin, "ai")));
					break;
				case "metadata":
					Object.assign(patch, input.metadata);
					break;
				case "state":
					patch.state = input.state;
					if (input.state === "candidate")
						await tx
							.update(regionReviews)
							.set({ reviewed: false })
							.where(eq(regionReviews.mediaId, s.mediaId));
					break;
				case "delete":
					await tx.delete(r).where(match);
					break;
				case "view":
					patch.viewedAt = new Date();
					patch.revision = row.revision;
					break;
				case "tag":
					if (!result || row.state !== "registered")
						throw new Error("Registered region required");
					await applyTags(tx, row.id, result);
					break;
				case "promote": {
					const items = await tx
						.select()
						.from(l)
						.where(and(eq(l.regionId, row.id), ne(l.origin, "rejected")));
					for (const { tagId } of items)
						if (tagId)
							await tx
								.insert(mediaTags)
								.values({ mediaId: s.mediaId, tagId })
								.onConflictDoUpdate({
									target: [
										mediaTags.mediaId,
										mediaTags.tagId,
										mediaTags.tagType,
									],
									set: { source: "manual", confidence: null },
									setWhere: eq(mediaTags.source, "AI"),
								});
					break;
				}
				case "link": {
					const key = `${input.kind}Id` as const;
					await tx
						.insert(l)
						.values({
							regionId: row.id,
							[key]: input.targetId,
							origin: input.remove ? "rejected" : "manual",
						})
						.onConflictDoUpdate({
							target: [l.regionId, l[key]],
							set: {
								origin: input.remove ? "rejected" : "manual",
								confidence: null,
							},
						});
					break;
				}
				case "tags": {
					const current = await tx
						.select({ id: tags.id, name: tags.name })
						.from(l)
						.innerJoin(tags, eq(tags.id, l.tagId))
						.where(and(eq(l.regionId, row.id), ne(l.origin, "rejected")));
					const expected = new Map(
						input.expected.map(({ id, name }) => [id, name]),
					);
					if (
						current.length !== expected.size ||
						current.some(({ id, name }) => expected.get(id) !== name)
					) {
						throw new ResourceConflictError(
							"Tags changed since editing began. Reload the tags and try again.",
						);
					}
					const names = await resolveTagNames(tx, input.entries);
					const removed = current
						.filter(({ name }) => !names.has(name))
						.map(({ id }) => id);
					const currentNames = new Set(current.map(({ name }) => name));
					const added = [...names]
						.filter((name) => !currentNames.has(name))
						.sort();
					if (removed.length > 0) {
						await tx
							.update(l)
							.set({ origin: "rejected", confidence: null })
							.where(and(eq(l.regionId, row.id), inArray(l.tagId, removed)));
					}
					if (added.length > 0) {
						await tx
							.insert(tags)
							.values(added.map((name) => ({ name })))
							.onConflictDoNothing({ target: tags.name });
						const assignments = await tx
							.select({ id: tags.id })
							.from(tags)
							.where(inArray(tags.name, added))
							.orderBy(tags.id)
							.for("key share");
						if (assignments.length !== added.length) {
							throw new ResourceConflictError(
								"One or more tags changed. Reload the tags and try again.",
							);
						}
						await tx
							.insert(l)
							.values(
								assignments.map(({ id }) => ({
									regionId: row.id,
									tagId: id,
									origin: "manual" as const,
								})),
							)
							.onConflictDoUpdate({
								target: [l.regionId, l.tagId],
								set: {
									origin: "manual",
									confidence: null,
								},
							});
					}
					break;
				}
			}
			if (input.action !== "delete") await tx.update(r).set(patch).where(match);
			// Fence old claims whenever a registered crop advances without changing pixels.
			if (
				row.state === "registered" &&
				(patch.state ?? row.state) === "registered" &&
				input.action !== "edit" &&
				input.action !== "delete" &&
				input.action !== "view"
			) {
				const active = await tx
					.select({ input: regionProcessingStates.input })
					.from(regionProcessingStates)
					.where(
						and(
							eq(regionProcessingStates.regionId, row.id),
							inArray(regionProcessingStates.status, [
								"pending",
								"in_progress",
							]),
						),
					)
					.for("update");
				for (const task of active) {
					await requestRegionVector(tx, {
						...regionVectorInputSchema.assert(task.input),
						revision: row.revision + 1,
					});
				}
			}
		}
		return listRegions(tx, s);
	});
}

export async function listRegionReviews(
	db: DrizzleExecutor,
	input: RegionReviewQuery,
	pendingRevision?: (id: string) => Promise<string | undefined>,
) {
	const pageSize = 24;
	const currentReview = and(
		eq(regionReviews.mediaId, medias.id),
		eq(regionReviews.sourceModifiedAt, medias.modifiedAt),
	);
	const localImages = and(
		eq(medias.mediaType, "image"),
		eq(mediaSources.type, "local"),
	);
	const pending = sql`${regionReviews.mediaId} IS NULL`;
	const matches =
		input.status === "pending"
			? pending
			: eq(regionReviews.reviewed, input.status === "reviewed");
	// Count the rows before a bookmarked image too: its page can change as other images are reviewed.
	const [summary] = await db
		.select({
			pending: sql<number>`count(*) filter (where ${pending})`.mapWith(Number),
			ready:
				sql<number>`count(*) filter (where not ${regionReviews.reviewed})`.mapWith(
					Number,
				),
			reviewed:
				sql<number>`count(*) filter (where ${regionReviews.reviewed})`.mapWith(
					Number,
				),
			before: input.image
				? sql<number>`count(*) filter (where ${matches} and ${medias.id} < ${input.image})`.mapWith(
						Number,
					)
				: sql<number>`0`,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.leftJoin(regionReviews, currentReview)
		.where(localImages);
	const { before, ...counts } = summary;
	const requested = input.image
		? Math.floor(before / pageSize) + 1
		: (input.page ?? 1);
	const pageNumber = Math.min(
		requested,
		Math.max(1, Math.ceil(counts[input.status] / pageSize)),
	);
	const rows = await db
		.select({
			mediaId: medias.id,
			sourceId: medias.mediaSourceId,
			fileName: medias.fileName,
			sourceRevision: regionReviews.sourceRevision,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.leftJoin(regionReviews, currentReview)
		.where(
			and(
				localImages,
				matches,
				input.after ? sql`${medias.id} > ${input.after}` : undefined,
			),
		)
		.offset(input.after ? 0 : (pageNumber - 1) * pageSize)
		.orderBy(asc(medias.id))
		.limit(pageSize + 1);
	const page = rows.slice(0, pageSize);
	const boxes = !page.length
		? []
		: await db
				.select({
					mediaId: r.mediaId,
					sourceRevision: r.sourceRevision,
					id: r.id,
					revision: r.revision,
					state: r.state,
					x: r.x,
					y: r.y,
					width: r.width,
					height: r.height,
				})
				.from(r)
				.innerJoin(medias, eq(medias.id, r.mediaId))
				.where(
					and(
						eq(r.sourceModifiedAt, medias.modifiedAt),
						inArray(
							r.mediaId,
							page.map((item) => item.mediaId),
						),
						ne(r.kind, "full"),
						ne(r.state, "excluded"),
					),
				);
	// Pending images can still have manual boxes. Hide boxes from old originals.
	const pendingRevisions = new Map<string, string | undefined>();
	if (pendingRevision) {
		for (const item of page)
			if (
				!item.sourceRevision &&
				boxes.some((box) => box.mediaId === item.mediaId)
			)
				pendingRevisions.set(item.mediaId, await pendingRevision(item.mediaId));
	}
	return {
		counts,
		page: pageNumber,
		pageSize,
		items: page.map((item) => ({
			...item,
			boxes: boxes
				.filter(
					(box) =>
						box.mediaId === item.mediaId &&
						(item.sourceRevision === null
							? !pendingRevision ||
								box.sourceRevision === pendingRevisions.get(item.mediaId)
							: box.sourceRevision === item.sourceRevision),
				)
				.map(({ mediaId, sourceRevision, ...box }) =>
					regionReviewBoxSchema.assert(box),
				),
		})),
		hasMore: rows.length > pageSize,
	};
}

export async function approveRegions(
	db: DrizzleExecutor,
	s: RegionSource,
	input: ApproveRegions,
) {
	return db.transaction(async (tx) => {
		await lockRegionSource(tx, s);
		if (input.sourceRevision !== s.revision) throw new Error("Source changed");
		const filter = and(
			eq(r.mediaId, s.mediaId),
			eq(r.sourceRevision, s.revision),
			ne(r.kind, "full"),
			eq(r.state, "candidate"),
		);
		const candidates = await tx
			.select({ id: r.id, revision: r.revision })
			.from(r)
			.where(filter)
			.for("update");
		const expected = new Map(input.candidates.map((c) => [c.id, c.revision]));
		if (
			expected.size !== candidates.length ||
			candidates.some((c) => expected.get(c.id) !== c.revision)
		)
			throw new Error("Candidates changed");
		const marked = await tx
			.update(regionReviews)
			.set({ reviewed: true })
			.where(
				and(
					eq(regionReviews.mediaId, s.mediaId),
					eq(regionReviews.sourceRevision, s.revision),
				),
			)
			.returning({ id: regionReviews.mediaId });
		if (!marked.length) throw new Error("Detection required");
		await tx
			.update(r)
			.set({
				state: "registered",
				revision: sql`${r.revision}+1`,
				updatedAt: new Date(),
			})
			.where(filter);
		return true;
	});
}
