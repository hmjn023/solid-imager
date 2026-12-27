import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@solid-imager/backend/db";
import { hasPendingModelWork } from "@solid-imager/backend/jobs/model-usage";
import { activeRuns } from "@solid-imager/db";
import {
	medias,
	mediaSources,
	mediaProcessingStates,
} from "@solid-imager/db/schema";

it("guards model removal for individual jobs and processing tickets until settlement", async () => {
	const [job] = await db
		.insert(activeRuns)
		.values({ type: "extract_embedding_vector" })
		.returning();
	expect(await hasPendingModelWork()).toBe(true);
	await db
		.update(activeRuns)
		.set({ status: "in_progress" })
		.where(eq(activeRuns.id, job.id));
	expect(await hasPendingModelWork()).toBe(true);
	await db
		.update(activeRuns)
		.set({ status: "completed" })
		.where(eq(activeRuns.id, job.id));
	expect(await hasPendingModelWork()).toBe(false);
	const [source] = await db
		.insert(mediaSources)
		.values({
			type: "local",
			name: "fixture",
			connectionInfo: { path: "/fixture" },
		})
		.returning();
	const [media] = await db
		.insert(medias)
		.values({
			mediaSourceId: source.id,
			fileName: "fixture.png",
			filePath: "fixture.png",
			width: 2,
			height: 2,
			mediaType: "image",
		})
		.returning();
	for (const kind of ["thumbnail", "tagging", "ccip"]) {
		await db.insert(mediaProcessingStates).values({
			mediaId: media.id,
			taskKind: kind,
			input: { mediaId: media.id, task: { kind } },
			requestedRevision: "fixture",
		});
		expect(await hasPendingModelWork()).toBe(kind !== "thumbnail");
		await db
			.delete(mediaProcessingStates)
			.where(eq(mediaProcessingStates.mediaId, media.id));
	}
});
