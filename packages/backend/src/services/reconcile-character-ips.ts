import type { DanbooruPost } from "@solid-imager/core/danbooru";
import {
	getProvenanceRank,
	isManualProvenance,
	PROVENANCE,
} from "@solid-imager/core/shared";
import { canonicalTagName } from "@solid-imager/core/tags";
import { provenanceOverwriteSql, type DrizzleExecutor } from "@solid-imager/db";
import {
	characterIpReconciliationPosts as checkpoints,
	characterIps,
	characters,
	ips,
	mediaIps,
	mediaUrls,
	tagDictionaryCharacterIps,
} from "@solid-imager/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { danbooruService } from "./danbooru-service";

/** Legacy media_ips provenance value emitted by pre-upgrade releases. */
export const LEGACY_CHARACTER_LINK_SOURCE = "character_link";

const DANBOORU_POST_PATH = /^\/posts\/([1-9][0-9]*)\/?$/;
const QUERY_CHUNK_SIZE = 2000;

export type ReconcileDanbooruFailure = {
	postId: number;
	mediaIds: string[];
	error: string;
};

export type ReconcileProgressEvent = {
	phase: "danbooru-fetch";
	current: number;
	total: number;
	postId: number;
	ok: boolean;
};

export type ReconcileCharacterIpsOptions = {
	/** When false (default), perform zero DB mutations and zero Danbooru API calls. */
	apply?: boolean;
	/** Refetch canonical Danbooru copyright tags before removing legacy rows. */
	refetchDanbooru?: boolean;
	/** Preserve existing source = 'manual' rows in character_ips for dictionary-known characters. */
	keepManualCharacterIps?: boolean;
	/** Skip modifying character_ips (allows media_ips cleanup when dictionary is empty). */
	skipCharacterIps?: boolean;
	/** Optional cap on distinct Danbooru posts refetched per run for incremental/resumable execution. */
	limit?: number;
	/** Optional injectable post fetcher; defaults to danbooruService.getPost. */
	getPost?: (postId: number) => Promise<DanbooruPost>;
	/** Optional progress callback for CLI reporting. */
	onProgress?: (event: ReconcileProgressEvent) => void;
};

export type ReconcileCharacterIpsReport = {
	mode: "dry-run" | "apply";
	dictionaryCharacterCount: number;
	charactersMatched: number;
	charactersUntouched: number;
	characterIpsAdded: number;
	characterIpsRemoved: number;
	mediaWithCharacterLink: number;
	characterLinkRowsTotal: number;
	danbooruRefetchCandidates: number;
	danbooruPostsFetched: number;
	danbooruPostsFailed: number;
	danbooruIpsRestored: number;
	characterLinkRowsDeleted: number;
	characterLinkRowsRetainedOnError: number;
	danbooruPostsSkippedByLimit: number;
	failures: ReconcileDanbooruFailure[];
};

/** Extract a Danbooru post ID from a canonical https://danbooru.donmai.us/posts/{id} URL. */
export function extractDanbooruPostId(rawUrl: string): number | null {
	const parsed = URL.parse(rawUrl.trim());
	if (
		!parsed ||
		parsed.protocol !== "https:" ||
		parsed.hostname !== "danbooru.donmai.us" ||
		parsed.username ||
		parsed.password ||
		parsed.port
	) {
		return null;
	}
	const match = DANBOORU_POST_PATH.exec(parsed.pathname);
	if (!match) return null;
	const id = Number(match[1]);
	return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

function chunkItems<T>(items: readonly T[], size = QUERY_CHUNK_SIZE): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function formatError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

type CharacterIpPlan = {
	characterId: string;
	ipIdsToRemove: string[];
	canonicalIpNamesToUpsert: string[];
	addedCount: number;
};

async function planCharacterIpsReconciliation(
	db: DrizzleExecutor,
	options: {
		keepManualCharacterIps: boolean;
		skipCharacterIps: boolean;
	},
): Promise<{
	dictionaryCharacterCount: number;
	charactersMatched: number;
	charactersUntouched: number;
	characterIpsAdded: number;
	characterIpsRemoved: number;
	plans: CharacterIpPlan[];
}> {
	const [dictCountRow] = await db
		.select({
			count: sql<number>`count(DISTINCT ${tagDictionaryCharacterIps.characterName})::int`,
		})
		.from(tagDictionaryCharacterIps);
	const dictionaryCharacterCount = Number(dictCountRow?.count ?? 0);

	if (dictionaryCharacterCount === 0 && !options.skipCharacterIps) {
		throw new Error(
			"tag_dictionary_character_ips is empty. Run the tag dictionary refresh first to populate canonical character-to-IP mappings, or pass --skip-character-ips to clean only legacy media_ips.source = 'character_link' rows.",
		);
	}

	if (options.skipCharacterIps) {
		return {
			dictionaryCharacterCount,
			charactersMatched: 0,
			charactersUntouched: 0,
			characterIpsAdded: 0,
			characterIpsRemoved: 0,
			plans: [],
		};
	}

	const characterRows = await db
		.select({ id: characters.id, name: characters.name })
		.from(characters);
	const allCharacters = characterRows.map(({ id, name }) => ({
		id,
		canonicalName: canonicalTagName(name),
	}));

	if (allCharacters.length === 0) {
		return {
			dictionaryCharacterCount,
			charactersMatched: 0,
			charactersUntouched: 0,
			characterIpsAdded: 0,
			characterIpsRemoved: 0,
			plans: [],
		};
	}

	const dictionaryIpsByChar = new Map<string, Set<string>>();
	const characterNames = [
		...new Set(allCharacters.map((c) => c.canonicalName)),
	];
	for (const chunk of chunkItems(characterNames)) {
		const dictRows = await db
			.select({
				characterName: tagDictionaryCharacterIps.characterName,
				ipName: tagDictionaryCharacterIps.ipName,
			})
			.from(tagDictionaryCharacterIps)
			.where(inArray(tagDictionaryCharacterIps.characterName, chunk));

		for (const row of dictRows) {
			const trimmedIp = row.ipName.trim();
			if (!trimmedIp) continue;
			let ipSet = dictionaryIpsByChar.get(row.characterName);
			if (!ipSet) {
				ipSet = new Set<string>();
				dictionaryIpsByChar.set(row.characterName, ipSet);
			}
			ipSet.add(trimmedIp);
		}
	}

	const existingByCharId = new Map<
		string,
		Array<{ ipId: string; ipName: string; source: string }>
	>();
	const matchedCharacterIds = allCharacters
		.filter((c) => dictionaryIpsByChar.has(c.canonicalName))
		.map((c) => c.id);

	for (const chunk of chunkItems(matchedCharacterIds)) {
		const rows = await db
			.select({
				characterId: characterIps.characterId,
				ipId: characterIps.ipId,
				ipName: ips.name,
				source: characterIps.source,
			})
			.from(characterIps)
			.innerJoin(ips, eq(ips.id, characterIps.ipId))
			.where(inArray(characterIps.characterId, chunk));

		for (const row of rows) {
			let list = existingByCharId.get(row.characterId);
			if (!list) {
				list = [];
				existingByCharId.set(row.characterId, list);
			}
			list.push({ ipId: row.ipId, ipName: row.ipName, source: row.source });
		}
	}

	let charactersMatched = 0;
	let charactersUntouched = 0;
	let characterIpsAdded = 0;
	let characterIpsRemoved = 0;
	const plans: CharacterIpPlan[] = [];

	for (const character of allCharacters) {
		const canonicalIps = dictionaryIpsByChar.get(character.canonicalName);
		if (!canonicalIps || canonicalIps.size === 0) {
			charactersUntouched++;
			continue;
		}
		charactersMatched++;

		const existingRows = existingByCharId.get(character.id) ?? [];
		const existingIpNames = new Set(existingRows.map((row) => row.ipName));

		const ipIdsToRemove: string[] = [];
		for (const row of existingRows) {
			if (canonicalIps.has(row.ipName)) continue;
			if (options.keepManualCharacterIps && isManualProvenance(row.source)) {
				continue;
			}
			ipIdsToRemove.push(row.ipId);
		}

		const canonicalIpNamesToUpsert: string[] = [];
		let addedCount = 0;
		for (const ipName of canonicalIps) {
			const existing = existingRows.find((row) => row.ipName === ipName);
			if (!existingIpNames.has(ipName)) {
				canonicalIpNamesToUpsert.push(ipName);
				addedCount++;
			} else if (existing && !isManualProvenance(existing.source)) {
				// Keep canonical dictionary provenance consistent without downgrading manual rows.
				if (existing.source !== PROVENANCE.DICTIONARY) {
					canonicalIpNamesToUpsert.push(ipName);
				}
			}
		}

		characterIpsAdded += addedCount;
		characterIpsRemoved += ipIdsToRemove.length;

		if (ipIdsToRemove.length > 0 || canonicalIpNamesToUpsert.length > 0) {
			plans.push({
				characterId: character.id,
				ipIdsToRemove,
				canonicalIpNamesToUpsert,
				addedCount,
			});
		}
	}

	return {
		dictionaryCharacterCount,
		charactersMatched,
		charactersUntouched,
		characterIpsAdded,
		characterIpsRemoved,
		plans,
	};
}

async function applyCharacterIpPlans(
	db: DrizzleExecutor,
	plans: readonly CharacterIpPlan[],
): Promise<void> {
	if (plans.length === 0) return;

	const allNeededIpNames = [
		...new Set(plans.flatMap((plan) => plan.canonicalIpNamesToUpsert)),
	];

	await db.transaction(async (tx) => {
		const ipIdByName = new Map<string, string>();
		for (const chunk of chunkItems(allNeededIpNames)) {
			await tx
				.insert(ips)
				.values(
					chunk.map((name) => ({
						name,
						source: PROVENANCE.DICTIONARY,
						description: "",
					})),
				)
				.onConflictDoNothing({ target: [ips.name] });

			const rows = await tx
				.select({ id: ips.id, name: ips.name })
				.from(ips)
				.where(inArray(ips.name, chunk));
			for (const row of rows) {
				ipIdByName.set(row.name, row.id);
			}
		}

		for (const plan of plans) {
			if (plan.ipIdsToRemove.length > 0) {
				await tx
					.delete(characterIps)
					.where(
						and(
							eq(characterIps.characterId, plan.characterId),
							inArray(characterIps.ipId, plan.ipIdsToRemove),
						),
					);
			}

			if (plan.canonicalIpNamesToUpsert.length > 0) {
				const values = plan.canonicalIpNamesToUpsert
					.map((name) => ipIdByName.get(name))
					.filter((ipId): ipId is string => ipId !== undefined)
					.map((ipId) => ({
						characterId: plan.characterId,
						ipId,
						source: PROVENANCE.DICTIONARY,
					}));
				if (values.length > 0) {
					await tx
						.insert(characterIps)
						.values(values)
						.onConflictDoUpdate({
							target: [characterIps.characterId, characterIps.ipId],
							set: {
								source: sql`excluded.source`,
							},
							setWhere: provenanceOverwriteSql(characterIps.source),
						});
				}
			}
		}
	});
}

function normalizeCopyrights(post: DanbooruPost): string[] {
	return [
		...new Set(
			post.tags.copyright
				.map((name) => name.trim())
				.filter((name) => name.length > 0),
		),
	];
}

/**
 * Reconcile polluted character_ips against tag_dictionary_character_ips and remove
 * legacy media_ips.source = 'character_link' rows, optionally refetching Danbooru
 * copyright tags before deletion.
 */
export async function reconcileCharacterIps(
	db: DrizzleExecutor,
	options: ReconcileCharacterIpsOptions = {},
): Promise<ReconcileCharacterIpsReport> {
	const apply = options.apply ?? false;
	const refetchDanbooru = options.refetchDanbooru ?? false;
	const keepManualCharacterIps = options.keepManualCharacterIps ?? false;
	const skipCharacterIps = options.skipCharacterIps ?? false;
	const limit = options.limit;

	if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
		throw new Error(`--limit must be a positive integer, received: ${limit}`);
	}

	const charPlan = await planCharacterIpsReconciliation(db, {
		keepManualCharacterIps,
		skipCharacterIps,
	});

	const legacyCounts = await db
		.select({
			mediaId: mediaIps.mediaId,
			rowCount: sql<number>`count(*)::int`,
		})
		.from(mediaIps)
		.where(eq(mediaIps.source, LEGACY_CHARACTER_LINK_SOURCE))
		.groupBy(mediaIps.mediaId);

	const rowCountByMediaId = new Map<string, number>();
	let characterLinkRowsTotal = 0;
	for (const row of legacyCounts) {
		const count = Number(row.rowCount);
		rowCountByMediaId.set(row.mediaId, count);
		characterLinkRowsTotal += count;
	}
	const mediaIdsWithLegacy = [...rowCountByMediaId.keys()].sort();

	const postIdsByMediaId = new Map<string, number[]>();
	const allCandidatePostIds = new Set<number>();
	for (const chunk of chunkItems(mediaIdsWithLegacy)) {
		const urlRows = await db
			.select({ mediaId: mediaUrls.mediaId, url: mediaUrls.url })
			.from(mediaUrls)
			.where(inArray(mediaUrls.mediaId, chunk));

		const perMediaSet = new Map<string, Set<number>>();
		for (const row of urlRows) {
			const postId = extractDanbooruPostId(row.url);
			if (postId === null) continue;
			allCandidatePostIds.add(postId);
			let set = perMediaSet.get(row.mediaId);
			if (!set) {
				set = new Set<number>();
				perMediaSet.set(row.mediaId, set);
			}
			set.add(postId);
		}
		for (const [mediaId, set] of perMediaSet) {
			postIdsByMediaId.set(
				mediaId,
				[...set].sort((a, b) => a - b),
			);
		}
	}

	const sortedCandidatePostIds = [...allCandidatePostIds].sort((a, b) => a - b);

	const report: ReconcileCharacterIpsReport = {
		mode: apply ? "apply" : "dry-run",
		dictionaryCharacterCount: charPlan.dictionaryCharacterCount,
		charactersMatched: charPlan.charactersMatched,
		charactersUntouched: charPlan.charactersUntouched,
		characterIpsAdded: charPlan.characterIpsAdded,
		characterIpsRemoved: charPlan.characterIpsRemoved,
		mediaWithCharacterLink: mediaIdsWithLegacy.length,
		characterLinkRowsTotal,
		danbooruRefetchCandidates: sortedCandidatePostIds.length,
		danbooruPostsFetched: 0,
		danbooruPostsFailed: 0,
		danbooruIpsRestored: 0,
		characterLinkRowsDeleted: 0,
		characterLinkRowsRetainedOnError: 0,
		danbooruPostsSkippedByLimit: 0,
		failures: [],
	};

	if (!apply) {
		return report;
	}

	await applyCharacterIpPlans(db, charPlan.plans);

	if (mediaIdsWithLegacy.length === 0) {
		return report;
	}

	if (!refetchDanbooru) {
		report.characterLinkRowsDeleted = await db.transaction(async (tx) => {
			const deleted = await tx
				.delete(mediaIps)
				.where(eq(mediaIps.source, LEGACY_CHARACTER_LINK_SOURCE))
				.returning({ mediaId: mediaIps.mediaId });
			await tx.delete(checkpoints);
			return deleted.length;
		});
		return report;
	}

	const getPost =
		options.getPost ?? ((postId: number) => danbooruService.getPost(postId));
	// A single media item may reference more posts than the entire run budget.
	// Resume only from posts still linked to media with pending legacy rows.
	const copyrightsByPost = new Map<number, string[]>();
	const savedMedia = new Set<string>();
	for (const chunk of chunkItems(mediaIdsWithLegacy)) {
		const rows = await db
			.select()
			.from(checkpoints)
			.where(inArray(checkpoints.mediaId, chunk));
		for (const row of rows) {
			savedMedia.add(row.mediaId);
			if (postIdsByMediaId.get(row.mediaId)?.includes(row.postId))
				copyrightsByPost.set(row.postId, row.copyrights);
		}
	}
	const missing = sortedCandidatePostIds.filter(
		(id) => !copyrightsByPost.has(id),
	);
	const postIdsToFetch = missing.slice(0, limit);
	const skippedPostIds = new Set(missing.slice(postIdsToFetch.length));
	report.danbooruPostsSkippedByLimit = skippedPostIds.size;

	const failedPostErrors = new Map<number, string>();
	const failureMediaIdsByPost = new Map<number, string[]>();

	for (let index = 0; index < postIdsToFetch.length; index++) {
		const postId = postIdsToFetch[index];
		try {
			const post = await getPost(postId);
			copyrightsByPost.set(postId, normalizeCopyrights(post));
			report.danbooruPostsFetched++;
			options.onProgress?.({
				phase: "danbooru-fetch",
				current: index + 1,
				total: postIdsToFetch.length,
				postId,
				ok: true,
			});
		} catch (error) {
			failedPostErrors.set(postId, formatError(error));
			report.danbooruPostsFailed++;
			options.onProgress?.({
				phase: "danbooru-fetch",
				current: index + 1,
				total: postIdsToFetch.length,
				postId,
				ok: false,
			});
		}
	}

	const danbooruRank = getProvenanceRank(PROVENANCE.DANBOORU);

	for (const mediaId of mediaIdsWithLegacy) {
		const rowCount = rowCountByMediaId.get(mediaId) ?? 0;
		const postIds = postIdsByMediaId.get(mediaId);

		if (!postIds || postIds.length === 0) {
			if (savedMedia.has(mediaId))
				await db.delete(checkpoints).where(eq(checkpoints.mediaId, mediaId));
			const deleted = await db
				.delete(mediaIps)
				.where(
					and(
						eq(mediaIps.mediaId, mediaId),
						eq(mediaIps.source, LEGACY_CHARACTER_LINK_SOURCE),
					),
				)
				.returning({ ipId: mediaIps.ipId });
			report.characterLinkRowsDeleted += deleted.length;
			continue;
		}

		const failedIds = postIds.filter((id) => failedPostErrors.has(id));
		const skipped = postIds.some((id) => skippedPostIds.has(id));
		if (limit !== undefined && (skipped || failedIds.length)) {
			const completed = postIds.flatMap((postId) => {
				const copyrights = copyrightsByPost.get(postId);
				return copyrights ? [{ mediaId, postId, copyrights }] : [];
			});
			for (const chunk of chunkItems(completed)) {
				await db.insert(checkpoints).values(chunk).onConflictDoNothing();
			}
		}
		if (skipped && !failedIds.length) continue;

		if (failedIds.length > 0) {
			report.characterLinkRowsRetainedOnError += rowCount;
			for (const postId of failedIds) {
				let mediaIds = failureMediaIdsByPost.get(postId);
				if (!mediaIds) {
					mediaIds = [];
					failureMediaIdsByPost.set(postId, mediaIds);
				}
				mediaIds.push(mediaId);
			}
			continue;
		}

		const copyrightNames = [
			...new Set(postIds.flatMap((id) => copyrightsByPost.get(id) ?? [])),
		];

		try {
			const result = await db.transaction(async (tx) => {
				if (savedMedia.has(mediaId))
					await tx.delete(checkpoints).where(eq(checkpoints.mediaId, mediaId));
				const existingRows = await tx
					.select({
						ipId: mediaIps.ipId,
						ipName: ips.name,
						source: mediaIps.source,
					})
					.from(mediaIps)
					.innerJoin(ips, eq(ips.id, mediaIps.ipId))
					.where(eq(mediaIps.mediaId, mediaId));

				const existingSourceByName = new Map(
					existingRows.map((row) => [row.ipName, row.source]),
				);

				const deleted = await tx
					.delete(mediaIps)
					.where(
						and(
							eq(mediaIps.mediaId, mediaId),
							eq(mediaIps.source, LEGACY_CHARACTER_LINK_SOURCE),
						),
					)
					.returning({ ipId: mediaIps.ipId });

				let restoredCount = 0;
				if (copyrightNames.length > 0) {
					await tx
						.insert(ips)
						.values(
							copyrightNames.map((name) => ({
								name,
								source: PROVENANCE.DANBOORU,
								description: "",
							})),
						)
						.onConflictDoNothing({ target: [ips.name] });

					const ipRows = await tx
						.select({ id: ips.id, name: ips.name })
						.from(ips)
						.where(inArray(ips.name, copyrightNames));

					if (ipRows.length > 0) {
						await tx
							.insert(mediaIps)
							.values(
								ipRows.map((ip) => ({
									mediaId,
									ipId: ip.id,
									confidence: null,
									source: PROVENANCE.DANBOORU,
								})),
							)
							.onConflictDoUpdate({
								target: [mediaIps.mediaId, mediaIps.ipId],
								set: {
									confidence: sql`excluded.confidence`,
									source: sql`excluded.source`,
								},
								setWhere: provenanceOverwriteSql(mediaIps.source),
							});

						for (const ip of ipRows) {
							const previousSource = existingSourceByName.get(ip.name);
							if (
								!previousSource ||
								previousSource === LEGACY_CHARACTER_LINK_SOURCE ||
								getProvenanceRank(previousSource) < danbooruRank
							) {
								restoredCount++;
							}
						}
					}
				}

				return { deletedCount: deleted.length, restoredCount };
			});

			report.characterLinkRowsDeleted += result.deletedCount;
			report.danbooruIpsRestored += result.restoredCount;
		} catch (error) {
			report.characterLinkRowsRetainedOnError += rowCount;
			const firstPostId = postIds[0];
			report.failures.push({
				postId: firstPostId,
				mediaIds: [mediaId],
				error: formatError(error),
			});
		}
	}

	for (const [postId, error] of failedPostErrors) {
		report.failures.push({
			postId,
			mediaIds: failureMediaIdsByPost.get(postId) ?? [],
			error,
		});
	}

	return report;
}
