import { createFixedMediaBatch, authority } from "@solid-imager/db";
import type { ThumbnailSize } from "@solid-imager/core/thumbnails";
import {
	CCIP_EMBEDDING_VERSION,
	CCIP_MODEL,
} from "@solid-imager/application/ccip";
import type { DrizzleExecutor } from "@solid-imager/db";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import {
	ccipEmbeddings,
	mediaCharacters,
	mediaIps,
	mediaRegions,
	mediaSources,
	medias,
	mediaTags,
} from "~/infrastructure/db/schema";

type ScanInput = { mediaSourceId?: string; force?: boolean };

/** Counts local images/videos without AI tags, characters, or IPs; force includes tagged media. */
function selectTaggingTargets(database: DrizzleExecutor, input: ScanInput) {
	return database
		.select({
			id: medias.id,
			source: medias.mediaSourceId,
			label: medias.fileName,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.where(
			and(
				inArray(medias.mediaType, ["image", "video"]),
				eq(mediaSources.type, "local"),
				input.mediaSourceId
					? eq(medias.mediaSourceId, input.mediaSourceId)
					: undefined,
				input.force
					? undefined
					: and(
							...[mediaTags, mediaCharacters, mediaIps].map((table) =>
								notExists(
									database
										.select({ exists: sql`1` })
										.from(table)
										.where(
											and(eq(table.mediaId, medias.id), eq(table.source, "AI")),
										),
								),
							),
						),
			),
		);
}
export async function countTaggingTargets(
	database: DrizzleExecutor,
	input: ScanInput,
): Promise<number> {
	const [row] = await database
		.select({ count: sql<number>`count(*)` })
		.from(selectTaggingTargets(database, input).as("targets"));
	return Number(row?.count ?? 0);
}

/** Counts local images/videos lacking a current full-media CCIP embedding; force includes existing embeddings. */
function selectCcipTargets(database: DrizzleExecutor, input: ScanInput) {
	return database
		.select({
			id: medias.id,
			source: medias.mediaSourceId,
			label: medias.fileName,
		})
		.from(medias)
		.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
		.where(
			and(
				inArray(medias.mediaType, ["image", "video"]),
				eq(mediaSources.type, "local"),
				input.mediaSourceId
					? eq(medias.mediaSourceId, input.mediaSourceId)
					: undefined,
				input.force
					? undefined
					: notExists(
							database
								.select({ exists: sql`1` })
								.from(mediaRegions)
								.innerJoin(
									ccipEmbeddings,
									eq(ccipEmbeddings.regionId, mediaRegions.id),
								)
								.where(
									and(
										eq(mediaRegions.mediaId, medias.id),
										eq(mediaRegions.kind, "full"),
										eq(ccipEmbeddings.model, CCIP_MODEL),
										eq(ccipEmbeddings.embeddingVersion, CCIP_EMBEDDING_VERSION),
										// Match the previous JS Date.getTime() comparison precision.
										sql`date_trunc('milliseconds', ${ccipEmbeddings.mediaModifiedAt}) = date_trunc('milliseconds', ${medias.modifiedAt})`,
									),
								),
						),
			),
		);
}
export async function countCcipTargets(
	database: DrizzleExecutor,
	input: ScanInput,
): Promise<number> {
	const [row] = await database
		.select({ count: sql<number>`count(*)` })
		.from(selectCcipTargets(database, input).as("targets"));
	return Number(row?.count ?? 0);
}

type FixedInput =
	| { kind: "tagging" | "ccip"; mediaSourceId?: string; force?: boolean }
	| {
			kind: "thumbnail";
			mediaSourceId: string;
			ids: string[];
			size: ThumbnailSize;
	  };
// Keep the selection and work in one snapshot. A retry only reopens existing items.
export async function queueFixedBatch(
	database: DrizzleExecutor,
	input: FixedInput,
) {
	return database.transaction(async (tx) => {
		if ((await authority(tx, "runtime")).authority !== "dedicated") return null;
		const matches =
			input.kind === "thumbnail"
				? tx
						.select({
							id: medias.id,
							source: medias.mediaSourceId,
							label: medias.fileName,
						})
						.from(medias)
						.where(
							and(
								eq(medias.mediaSourceId, input.mediaSourceId),
								sql`${medias.id} in (select jsonb_array_elements_text(${JSON.stringify(input.ids)}::text::jsonb)::uuid)`,
							),
						)
				: input.kind === "ccip"
					? selectCcipTargets(tx, input)
					: selectTaggingTargets(tx, input);
		return createFixedMediaBatch(tx, input, matches);
	});
}
