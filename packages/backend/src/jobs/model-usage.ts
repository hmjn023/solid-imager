import { activeRuns } from "@solid-imager/db";
import {
	mediaProcessingStates as media,
	regionProcessingStates as regions,
} from "@solid-imager/db/schema";
import { and, inArray } from "drizzle-orm";
import { db } from "../db";

// Individual jobs and processing tickets can outlive their batch dispatcher.
export async function hasPendingModelWork() {
	const live: ("pending" | "in_progress")[] = ["pending", "in_progress"];
	const rows = await db
		.select({ id: activeRuns.id })
		.from(activeRuns)
		.where(
			and(
				inArray(activeRuns.status, live),
				inArray(activeRuns.type, [
					"batch_ccip_parent",
					"batch_ccip_dispatch",
					"bulk_tagging_parent",
					"bulk_tagging_dispatch",
					"batch_embedding_parent",
					"extract_embedding_batch",
					"auto_tagging",
					"extract_ccip_vector",
					"extract_embedding_vector",
					"region_tagging",
					"region_detection",
					"region_detection_parent",
				]),
			),
		)
		.unionAll(
			db
				.select({ id: media.mediaId })
				.from(media)
				.where(
					and(
						inArray(media.status, live),
						inArray(media.taskKind, ["tagging", "ccip"]),
					),
				),
		)
		.unionAll(
			db
				.select({ id: regions.regionId })
				.from(regions)
				.where(inArray(regions.status, live)),
		)
		.limit(1);
	return rows.length > 0;
}
