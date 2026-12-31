import { inferenceStages, workerAiStages } from "@solid-imager/core/jobs";
import { activeRuns } from "@solid-imager/db";
import {
	mediaProcessingStates as media,
	regionProcessingStates as regions,
} from "@solid-imager/db/schema";
import { and, inArray } from "drizzle-orm";
import { db } from "../db";

// Include processing tickets even when the model queue has no pending work rows.
export async function hasPendingModelWork() {
	const live: ("pending" | "in_progress")[] = ["pending", "in_progress"];
	const rows = await db
		.select({ id: activeRuns.id })
		.from(activeRuns)
		.where(
			and(
				inArray(activeRuns.status, live),
				inArray(activeRuns.type, [
					...inferenceStages.map((stage) => stage.parent),
					...workerAiStages.flat(),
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
