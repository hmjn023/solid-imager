import type { Transaction } from "@solid-imager/core/ports";
import { regionDetectionKey } from "@solid-imager/db";
import { mediaRegions, medias, regionLinks } from "@solid-imager/db/schema";
import { and, eq, ne, sql } from "drizzle-orm";
import { getExecutor } from "../db/executor";
import { originalBox } from "./region-backup";
import { regionSource } from "./region-source";

/** Clone editable regions and their decisions, never source-specific jobs or vectors. */
export async function copyMediaRegions(
	sourceId: string,
	targetId: string,
	transaction: Transaction,
) {
	const tx = getExecutor(transaction);
	// Region writers acquire the same lock. Keep it until move deletes the original.
	const [locked] = await tx
		.select({ id: medias.id })
		.from(medias)
		.where(eq(medias.id, sourceId))
		.for("update");
	if (!locked) throw new Error("Source media disappeared during transfer");
	const rows = await tx
		.select()
		.from(mediaRegions)
		.where(
			and(eq(mediaRegions.mediaId, sourceId), ne(mediaRegions.kind, "full")),
		);
	if (!rows.length) return;
	const source = await regionSource(sourceId, tx);
	const target = await regionSource(targetId, tx);
	if (source.digest !== target.digest)
		throw new Error("Image changed during transfer");
	for (const row of rows) {
		const current = row.sourceRevision === source.revision;
		const box = originalBox(row.detectionKey);
		const [copy] = await tx
			.insert(mediaRegions)
			.values({
				...row,
				id: undefined,
				mediaId: targetId,
				sourceModifiedAt: sql`${target.exactModifiedAt}::timestamp`,
				sourceRevision: current ? target.revision : null,
				detectionKey:
					current && box && row.detector && row.detectorVersion
						? regionDetectionKey(target, row.detector, row.detectorVersion, box)
						: null,
			})
			.returning({ id: mediaRegions.id });
		const links = await tx
			.select()
			.from(regionLinks)
			.where(eq(regionLinks.regionId, row.id));
		if (links.length)
			await tx
				.insert(regionLinks)
				.values(
					links.map((link) => ({ ...link, id: undefined, regionId: copy.id })),
				);
	}
}
