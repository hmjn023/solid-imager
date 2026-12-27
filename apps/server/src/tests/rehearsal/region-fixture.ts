import { join } from "node:path";
import sharp from "sharp";
import { regionVectorRevision } from "@solid-imager/db";
import {
	mediaSources,
	medias,
	mediaRegions,
	ccipEmbeddings,
	regionProcessingStates,
} from "@solid-imager/db/schema";
import { db } from "@solid-imager/backend/db";
import { vectorInput } from "@solid-imager/backend/jobs/region-vectors";
import { regionSource } from "@solid-imager/backend/services/region-source";

// Shared by the PGlite model and the Bun.SQL PostgreSQL rehearsal.
export function regionFixture() {
	const sourceId = crypto.randomUUID();
	const other = crypto.randomUUID();
	const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
	const regions = Array.from({ length: 6 }, () => crypto.randomUUID());
	const anchor = { mediaId: ids[0], id: regions[0], revision: 1, topK: 2 };
	return {
		sourceId,
		ids,
		regions,
		anchor,
		async seed(root: string) {
			for (const id of [sourceId, other])
				await db.insert(mediaSources).values({
					id,
					name: id,
					type: "local",
					connectionInfo: { path: root },
				});
			for (const [i, id] of ids.entries()) {
				const filePath = id + ".png";
				await sharp({
					create: { width: 80, height: 60, channels: 3, background: "white" },
				})
					.png()
					.toFile(join(root, filePath));
				await db.insert(medias).values({
					id,
					mediaSourceId: i === 3 ? other : sourceId,
					fileName: filePath,
					filePath,
					mediaType: "image",
					width: 80,
					height: 60,
					modifiedAt: new Date(0),
				});
			}
			for (const [i, parent] of [0, 1, 1, 2, 3, 0].entries()) {
				const mediaId = ids[parent];
				const source = await regionSource(mediaId);
				const [region] = await db
					.insert(mediaRegions)
					.values({
						id: regions[i],
						mediaId,
						kind: "manual",
						state: "registered",
						x: i === 2 ? 0.5 : 0,
						y: 0,
						width: 0.5,
						height: 1,
						sourceModifiedAt: source.modifiedAt,
						sourceRevision: source.revision,
					})
					.returning();
				const input = vectorInput(source, region, "ccip");
				const revision = regionVectorRevision(input);
				await db.insert(regionProcessingStates).values({
					input,
					regionId: region.id,
					taskKind: "ccip",
					status: "ready",
					availableAt: null,
					requestedRevision: revision,
					completedRevision: revision,
				});
				await db.insert(ccipEmbeddings).values({
					regionId: region.id,
					model: input.model,
					embeddingVersion: input.embeddingVersion,
					mediaModifiedAt: source.modifiedAt,
					extractedAt: new Date(),
					embedding: Array.from({ length: 768 }, (_, j) =>
						j === 0 ? 1 : j === 1 ? i : 0,
					),
				});
			}
		},
	};
}
