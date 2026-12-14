import { and, eq, inArray, sql } from "drizzle-orm";
import { assertRegion, lockRegionSource, changeRegion } from "@solid-imager/db";
import { jobs } from "@solid-imager/db/schema";
import type { RegionRef } from "@solid-imager/core/tagging";
import type { JobOutput } from "@solid-imager/core/jobs";
import { db } from "../db";
import { getExecutor } from "../db/executor";
import { regionSource, verifySource } from "../services/region-source";
import { render } from "../services/region-render";
import { taggingService } from "../services/tagging-service";

export async function queueRegionTags(targets: RegionRef[]) {
	const source = await regionSource(targets[0].mediaId);
	return db.transaction(async (tx) => {
		await lockRegionSource(tx, source);
		const ids = new Set<string>();
		for (const target of targets) {
			if (target.mediaId !== source.mediaId)
				throw new Error("Select regions from one image");
			const region = await assertRegion(tx, source, target);
			if (region.state !== "registered")
				throw new Error("Only registered regions can be queued");
			const [existing] = await tx
				.select({ id: jobs.id })
				.from(jobs)
				.where(
					and(
						eq(jobs.type, "region_tagging"),
						eq(jobs.mediaSourceId, source.mediaSourceId),
						inArray(jobs.status, ["pending", "in_progress"]),
						sql`${jobs.payload} @> ${JSON.stringify(target)}::jsonb`,
					),
				)
				.limit(1);
			if (existing) {
				ids.add(existing.id);
				continue;
			}
			const [job] = await tx
				.insert(jobs)
				.values({
					type: "region_tagging",
					mediaSourceId: source.mediaSourceId,
					payload: target,
				})
				.returning({ id: jobs.id });
			ids.add(job.id);
		}
		return Array.from(ids);
	});
}

export async function prepareRegionTags(
	ref: RegionRef,
	sourceId: string,
	output: JobOutput,
) {
	const source = await regionSource(ref.mediaId);
	if (source.mediaSourceId !== sourceId)
		throw new Error("Mismatched region source");
	const region = await assertRegion(db, source, ref);
	if (region.state !== "registered")
		throw new Error("Region no longer registered");
	const crop = await render(source, ref, false);
	const tags = await taggingService.getTags(
		new Uint8Array(Buffer.from(crop.imageBase64, "base64")).buffer,
	);
	await verifySource(source);
	// finishAttempt owns the claim lock and commits the tag update with completion.
	output.write = async (tx) => {
		await changeRegion(
			getExecutor(tx),
			source,
			{ ...ref, action: "tag" },
			tags,
		);
	};
}
