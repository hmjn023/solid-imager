import type { Author } from "@solid-imager/core/authors";
import {
	DEFAULT_BATCH_MEDIA_DETAILS_SECTIONS,
	type BatchMediaDetailsItem,
	type BatchMediaDetailsRequest,
	type BatchMediaDetailsResponse,
	type BatchMediaDetailsSection,
	type Media,
	type MediaActivity,
	type MediaCharacter,
	type MediaCharacterIp,
	type MediaGenerationInfo,
	type MediaGenerationSummary,
	type MediaIp,
	type MediaTag,
	type MediaUrl,
} from "@solid-imager/core/media";
import { isMediaStatus } from "@solid-imager/core/utils";
import { asc, eq, inArray } from "drizzle-orm";
import {
	authorAccounts,
	authors,
	characterIps,
	characters,
	ips,
	mediaAuthors,
	mediaCharacters,
	mediaDetails,
	mediaGenerationInfo,
	mediaIps,
	medias,
	mediaTags,
	mediaUrls,
	tags,
} from "../schema";
import type { DrizzleExecutor } from "../types";
import { mapAuthor } from "./author-repository";

function mapMediaRow(dbMedia: typeof medias.$inferSelect): Media {
	return {
		id: dbMedia.id,
		mediaSourceId: dbMedia.mediaSourceId,
		filePath: dbMedia.filePath,
		fileName: dbMedia.fileName,
		mediaType: dbMedia.mediaType,
		width: dbMedia.width,
		height: dbMedia.height,
		fileSize: dbMedia.fileSize,
		description: dbMedia.description,
		createdAt: dbMedia.createdAt,
		modifiedAt: dbMedia.modifiedAt,
		indexedAt: dbMedia.indexedAt,
		status: isMediaStatus(dbMedia.status) ? dbMedia.status : "active",
	};
}

function mapActivityRow(
	row: typeof mediaDetails.$inferSelect | null,
): MediaActivity {
	return {
		rating: row?.rating ?? 0,
		favorite: row?.favorite ?? false,
		viewCount: row?.viewCount ?? 0,
		lastViewedAt: row?.lastViewedAt?.getTime() ? row.lastViewedAt : null,
	};
}

function mapUrlRow(dbUrl: typeof mediaUrls.$inferSelect): MediaUrl {
	return {
		id: dbUrl.id,
		mediaId: dbUrl.mediaId,
		url: dbUrl.url,
		createdAt: dbUrl.createdAt,
		updatedAt: dbUrl.updatedAt,
	};
}

function normalizeGenerationSummary(row: {
	mediaId: string;
	prompt: string | null;
	negativePrompt: string | null;
	loras: unknown;
	vae: string | null;
	hypernetworks: unknown;
	embeddings: unknown;
	aiGenerated: boolean | null;
	modelName: string | null;
	seed: number | null;
	cfgScale: number | null;
	steps: number | null;
}): MediaGenerationSummary {
	return {
		mediaId: row.mediaId,
		prompt: row.prompt,
		negativePrompt: row.negativePrompt,
		loras: row.loras,
		vae: row.vae,
		hypernetworks: row.hypernetworks,
		embeddings: row.embeddings,
		aiGenerated: row.aiGenerated ?? false,
		modelName: row.modelName ?? "",
		seed: row.seed ?? -1,
		cfgScale: row.cfgScale ?? 0,
		steps: row.steps ?? 0,
	};
}

export function compareMediaCharacterIps(
	a: MediaCharacterIp,
	b: MediaCharacterIp,
): number {
	return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * Bulk-loads persisted media details with batched `inArray` queries only for
 * requested sections. Never reads disk or triggers metadata extraction.
 */
export async function readBatchMediaDetails(
	db: DrizzleExecutor,
	input: BatchMediaDetailsRequest,
): Promise<BatchMediaDetailsResponse> {
	if (input.items.length === 0) {
		return { results: [] };
	}

	const sections = new Set<BatchMediaDetailsSection>(
		input.include ?? DEFAULT_BATCH_MEDIA_DETAILS_SECTIONS,
	);
	const requestedIds = [
		...new Set(input.items.map((item) => item.mediaId.toLowerCase())),
	];

	const mediaRows = await db
		.select()
		.from(medias)
		.where(inArray(medias.id, requestedIds));
	const mediaById = new Map(mediaRows.map((row) => [row.id, row]));

	// Only hydrate relations for IDs whose requested sourceId matches the DB row.
	const matchedIdSet = new Set<string>();
	for (const item of input.items) {
		const row = mediaById.get(item.mediaId.toLowerCase());
		if (row && row.mediaSourceId === item.sourceId.toLowerCase()) {
			matchedIdSet.add(row.id);
		}
	}
	const matchedIds = [...matchedIdSet];

	const activitiesByMedia = new Map<string, MediaActivity>();
	const tagsByMedia = new Map<string, MediaTag[]>();
	const charactersByMedia = new Map<string, MediaCharacter[]>();
	const ipsByMedia = new Map<string, MediaIp[]>();
	const authorsByMedia = new Map<string, Author[]>();
	const urlsByMedia = new Map<string, MediaUrl[]>();
	const generationSummaryByMedia = new Map<string, MediaGenerationSummary>();
	const generationInfoByMedia = new Map<string, MediaGenerationInfo>();

	if (matchedIds.length > 0) {
		const tasks: Promise<void>[] = [];

		if (sections.has("activity")) {
			tasks.push(
				db
					.select()
					.from(mediaDetails)
					.where(inArray(mediaDetails.mediaId, matchedIds))
					.then((rows) => {
						for (const row of rows) {
							activitiesByMedia.set(row.mediaId, mapActivityRow(row));
						}
					}),
			);
		}

		if (sections.has("tags")) {
			tasks.push(
				db
					.select({ mt: mediaTags, tag: tags })
					.from(mediaTags)
					.innerJoin(tags, eq(mediaTags.tagId, tags.id))
					.where(inArray(mediaTags.mediaId, matchedIds))
					.orderBy(asc(mediaTags.tagType), asc(tags.name), asc(tags.id))
					.then((rows) => {
						for (const { mt, tag } of rows) {
							const list = tagsByMedia.get(mt.mediaId) ?? [];
							list.push({
								...tag,
								type: mt.tagType,
								source: mt.source,
								confidence: mt.confidence,
							});
							tagsByMedia.set(mt.mediaId, list);
						}
					}),
			);
		}

		if (sections.has("characters")) {
			tasks.push(
				(async () => {
					const rows = await db
						.select({ mc: mediaCharacters, character: characters })
						.from(mediaCharacters)
						.innerJoin(
							characters,
							eq(mediaCharacters.characterId, characters.id),
						)
						.where(inArray(mediaCharacters.mediaId, matchedIds))
						.orderBy(asc(characters.name), asc(characters.id));
					const uniqueCharIds = [
						...new Set(rows.map((row) => row.character.id)),
					];
					const ipsByCharacter = new Map<string, MediaCharacterIp[]>();
					if (uniqueCharIds.length > 0) {
						const linkRows = await db
							.select({
								characterId: characterIps.characterId,
								linkSource: characterIps.source,
								ipId: ips.id,
								ipName: ips.name,
							})
							.from(characterIps)
							.innerJoin(ips, eq(characterIps.ipId, ips.id))
							.where(inArray(characterIps.characterId, uniqueCharIds))
							.orderBy(asc(ips.name), asc(ips.id));
						for (const link of linkRows) {
							const list = ipsByCharacter.get(link.characterId) ?? [];
							list.push({
								id: link.ipId,
								name: link.ipName,
								linkSource: link.linkSource,
							});
							ipsByCharacter.set(link.characterId, list);
						}
						for (const list of ipsByCharacter.values()) {
							list.sort(compareMediaCharacterIps);
						}
					}
					for (const { mc, character } of rows) {
						const list = charactersByMedia.get(mc.mediaId) ?? [];
						list.push({
							...character,
							confidence: mc.confidence,
							linkSource: mc.source,
							ips: ipsByCharacter.get(character.id) ?? [],
						});
						charactersByMedia.set(mc.mediaId, list);
					}
				})(),
			);
		}

		if (sections.has("ips")) {
			tasks.push(
				db
					.select({ mi: mediaIps, ip: ips })
					.from(mediaIps)
					.innerJoin(ips, eq(mediaIps.ipId, ips.id))
					.where(inArray(mediaIps.mediaId, matchedIds))
					.orderBy(asc(ips.name), asc(ips.id))
					.then((rows) => {
						for (const { mi, ip } of rows) {
							const list = ipsByMedia.get(mi.mediaId) ?? [];
							list.push({
								...ip,
								confidence: mi.confidence,
								linkSource: mi.source,
							});
							ipsByMedia.set(mi.mediaId, list);
						}
					}),
			);
		}

		if (sections.has("authors")) {
			tasks.push(
				(async () => {
					const links = await db
						.select({ mediaId: mediaAuthors.mediaId, author: authors })
						.from(mediaAuthors)
						.innerJoin(authors, eq(mediaAuthors.authorId, authors.id))
						.where(inArray(mediaAuthors.mediaId, matchedIds))
						.orderBy(asc(authors.name), asc(authors.id));
					const authorIds = [...new Set(links.map((link) => link.author.id))];
					const accountsByAuthor = new Map<
						string,
						(typeof authorAccounts.$inferSelect)[]
					>();
					if (authorIds.length > 0) {
						const accounts = await db
							.select()
							.from(authorAccounts)
							.where(inArray(authorAccounts.authorId, authorIds))
							.orderBy(asc(authorAccounts.createdAt), asc(authorAccounts.id));
						for (const account of accounts) {
							const list = accountsByAuthor.get(account.authorId) ?? [];
							list.push(account);
							accountsByAuthor.set(account.authorId, list);
						}
					}
					for (const { mediaId, author } of links) {
						const list = authorsByMedia.get(mediaId) ?? [];
						list.push(mapAuthor(author, accountsByAuthor.get(author.id) ?? []));
						authorsByMedia.set(mediaId, list);
					}
				})(),
			);
		}

		if (sections.has("urls")) {
			tasks.push(
				db
					.select()
					.from(mediaUrls)
					.where(inArray(mediaUrls.mediaId, matchedIds))
					.orderBy(asc(mediaUrls.createdAt), asc(mediaUrls.id))
					.then((rows) => {
						for (const row of rows) {
							const list = urlsByMedia.get(row.mediaId) ?? [];
							list.push(mapUrlRow(row));
							urlsByMedia.set(row.mediaId, list);
						}
					}),
			);
		}

		const wantInfo = sections.has("generationInfo");
		const wantSummary = sections.has("generationSummary");
		if (wantInfo) {
			tasks.push(
				db
					.select()
					.from(mediaGenerationInfo)
					.where(inArray(mediaGenerationInfo.mediaId, matchedIds))
					.then((rows) => {
						for (const row of rows) {
							const summary = normalizeGenerationSummary(row);
							generationInfoByMedia.set(row.mediaId, {
								...summary,
								metadata: row.metadata,
								workflow: row.workflow,
							});
							if (wantSummary) {
								generationSummaryByMedia.set(row.mediaId, summary);
							}
						}
					}),
			);
		} else if (wantSummary) {
			// Project only lightweight columns so heavy workflow/metadata JSONB stays in DB.
			tasks.push(
				db
					.select({
						mediaId: mediaGenerationInfo.mediaId,
						prompt: mediaGenerationInfo.prompt,
						negativePrompt: mediaGenerationInfo.negativePrompt,
						loras: mediaGenerationInfo.loras,
						vae: mediaGenerationInfo.vae,
						hypernetworks: mediaGenerationInfo.hypernetworks,
						embeddings: mediaGenerationInfo.embeddings,
						aiGenerated: mediaGenerationInfo.aiGenerated,
						modelName: mediaGenerationInfo.modelName,
						seed: mediaGenerationInfo.seed,
						cfgScale: mediaGenerationInfo.cfgScale,
						steps: mediaGenerationInfo.steps,
					})
					.from(mediaGenerationInfo)
					.where(inArray(mediaGenerationInfo.mediaId, matchedIds))
					.then((rows) => {
						for (const row of rows) {
							generationSummaryByMedia.set(
								row.mediaId,
								normalizeGenerationSummary(row),
							);
						}
					}),
			);
		}

		await Promise.all(tasks);
	}

	const results: BatchMediaDetailsResponse["results"] = input.items.map(
		(item) => {
			const row = mediaById.get(item.mediaId.toLowerCase());
			if (!row) {
				return {
					sourceId: item.sourceId,
					mediaId: item.mediaId,
					status: "not_found" as const,
				};
			}
			if (row.mediaSourceId !== item.sourceId.toLowerCase()) {
				return {
					sourceId: item.sourceId,
					mediaId: item.mediaId,
					status: "source_mismatch" as const,
				};
			}
			const media: BatchMediaDetailsItem = {
				...mapMediaRow(row),
				...(sections.has("activity") && {
					activity: activitiesByMedia.get(row.id) ?? mapActivityRow(null),
				}),
				...(sections.has("tags") && {
					tags: tagsByMedia.get(row.id) ?? [],
				}),
				...(sections.has("characters") && {
					characters: charactersByMedia.get(row.id) ?? [],
				}),
				...(sections.has("ips") && {
					ips: ipsByMedia.get(row.id) ?? [],
				}),
				...(sections.has("authors") && {
					authors: authorsByMedia.get(row.id) ?? [],
				}),
				...(sections.has("urls") && {
					urls: urlsByMedia.get(row.id) ?? [],
				}),
				...(sections.has("generationSummary") && {
					generationSummary: generationSummaryByMedia.get(row.id) ?? null,
				}),
				...(sections.has("generationInfo") && {
					generationInfo: generationInfoByMedia.get(row.id) ?? null,
				}),
			};
			return {
				sourceId: item.sourceId,
				mediaId: item.mediaId,
				status: "found" as const,
				media,
			};
		},
	);

	return { results };
}
