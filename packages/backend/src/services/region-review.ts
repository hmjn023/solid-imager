import { localConnectionSchema } from "@solid-imager/core/sources";
import type { RegionReviewQuery } from "@solid-imager/core/tagging";
import { listRegionReviews } from "@solid-imager/db";
import { medias, mediaSources, regionReviews } from "@solid-imager/db/schema";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { db } from "../db";
import { matchesRegionCheckpoint, regionBackupSource } from "./region-source";

// Check originals outside the batch transaction. A concurrent detection may
// replace the checkpoint while the file is being read, so fence the deletion.
async function reopenChanged(mediaId: string, revision: string) {
	await db
		.delete(regionReviews)
		.where(
			and(
				eq(regionReviews.mediaId, mediaId),
				eq(regionReviews.sourceRevision, revision),
			),
		);
}

export async function refreshRegionCheckpoints(mode: "list" | "detect") {
	let after: string | undefined;
	for (;;) {
		const rows = await db
			.select({
				mediaId: regionReviews.mediaId,
				revision: regionReviews.sourceRevision,
				connectionInfo: mediaSources.connectionInfo,
				filePath: medias.filePath,
				mediaSourceId: medias.mediaSourceId,
				modifiedAt: medias.modifiedAt,
				exactModifiedAt: sql<string>`${medias.modifiedAt}::text`,
			})
			.from(regionReviews)
			.innerJoin(medias, eq(medias.id, regionReviews.mediaId))
			.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
			.where(
				and(
					eq(mediaSources.type, "local"),
					eq(medias.mediaType, "image"),
					eq(regionReviews.sourceModifiedAt, medias.modifiedAt),
					after ? gt(regionReviews.mediaId, after) : undefined,
				),
			)
			.orderBy(asc(regionReviews.mediaId))
			.limit(128);
		for (let i = 0; i < rows.length; i += 4)
			await Promise.all(
				rows.slice(i, i + 4).map(async (row) => {
					const path = localConnectionSchema.assert(row.connectionInfo).path;
					// An unavailable mount cannot prove the original changed.
					const matches = await matchesRegionCheckpoint(
						{ ...row, path },
						row.revision,
						mode,
					).catch(() => null);
					if (matches === false) await reopenChanged(row.mediaId, row.revision);
				}),
			);
		if (rows.length < 128) return;
		after = rows.at(-1)?.mediaId;
	}
}

export async function readRegionReviews(input: RegionReviewQuery) {
	// Pending items have no checkpoint to inspect on the page itself.
	if (input.status === "pending") await refreshRegionCheckpoints("list");
	for (;;) {
		const page = await listRegionReviews(
			db,
			input,
			async (id) => (await regionBackupSource(id))?.revision,
		);
		let changed = false;
		for (const item of page.items) {
			if (!item.sourceRevision) continue;
			const source = await regionBackupSource(item.mediaId);
			if (source && source.revision !== item.sourceRevision) {
				await reopenChanged(item.mediaId, item.sourceRevision);
				changed = true;
			}
		}
		if (!changed) return page;
		// Recalculate counts, bookmarks and page boundaries after invalidation.
	}
}
