import { bindJsonb } from "../jsonb";
import { activeClaim } from "./job-lease";
import {
	canonicalTagName,
	normalizeTagDictionaryQuery,
	TAG_DICTIONARY_JOB,
	TAG_DICTIONARY_PAGE_SIZE,
	tagDictionaryStatusSchema,
	type TagDictionaryRepository,
	type TagDictionaryResolvedEntry,
	type TagDictionaryResolveItem,
	type TagDictionaryResolveMatchKind,
	type TagDictionaryResolveResult,
} from "@solid-imager/core/tags";
import {
	and,
	count as countRows,
	desc,
	eq,
	inArray,
	isNull,
	notExists,
	sql,
} from "drizzle-orm";
import { activeRuns as jobs } from "../run-storage";
import {
	tagDictionaryAttributes as attributes,
	tagDictionaryCharacterIps as characterIps,
	tagDictionarySnapshots as snapshots,
	tagDictionaryTags as tags,
	tagDictionaryWiki as wiki,
	tags as libraryTags,
} from "../schema";
import type { DrizzleExecutor } from "../types";
import { lockTagNames, mergeTag } from "./tag-migration";

const summaryFields = {
	name: tags.name,
	category: tags.category,
	postCount: tags.postCount,
	japanese: tags.japanese,
	aliases: tags.aliases,
	wikiNames: wiki.otherNames,
	attributes: attributes.attributes,
};
const LEGACY_MIGRATION_BATCH_SIZE = 30;

const MATCH_KIND_PRIORITY: Record<
	Exclude<TagDictionaryResolveMatchKind, "exact">,
	number
> = {
	alias: 0,
	japanese: 1,
	wiki: 2,
};

async function lookupDictionaryCandidates(
	db: DrizzleExecutor,
	names: readonly string[],
) {
	const inputs = [...new Set(names)].map((name) => {
		const trimmed = name.trim();
		const normalized = trimmed.normalize("NFKC");
		const canonical = [
			...new Set(
				[canonicalTagName(trimmed), canonicalTagName(normalized)].filter(
					Boolean,
				),
			),
		];
		const spellings = new Set([
			trimmed,
			normalized,
			normalizeTagDictionaryQuery(trimmed),
			...canonical,
		]);
		spellings.delete("");
		return { name, canonical, spellings };
	});
	const spellings = [
		...new Set(inputs.flatMap((input) => [...input.spellings])),
	];
	const canonicalNames = new Set<string>();
	const alternatives = new Map<
		string,
		Map<string, Exclude<TagDictionaryResolveMatchKind, "exact">>
	>();
	if (!spellings.length) {
		return { inputs, canonicalNames, alternatives };
	}

	const keys = sql`array(select jsonb_array_elements_text(${bindJsonb(spellings)}))`;
	// Filter each dictionary field separately so its index can serve the lookup.
	const candidates = await db.select({
		name: sql<string>`name`,
		spelling: sql<string>`spelling`,
		source: sql<TagDictionaryResolveMatchKind>`source`,
	}).from(sql`(
		select name, name as spelling, 'exact' as source
		from ${tags} where name = any(${keys})
		union all
		select name, japanese, 'japanese' as source
		from ${tags} where japanese = any(${keys})
		union all
		select name, jsonb_array_elements_text(aliases), 'alias' as source
		from ${tags} where aliases ?| ${keys}
		union all
		select entry.name, jsonb_array_elements_text(page.other_names), 'wiki' as source
		from ${wiki} page join ${tags} entry on entry.name = page.name
		where page.other_names ?| ${keys}
	) candidates`);
	for (const candidate of candidates) {
		if (candidate.source === "exact") {
			canonicalNames.add(candidate.name);
		} else {
			const matches =
				alternatives.get(candidate.spelling) ??
				new Map<string, Exclude<TagDictionaryResolveMatchKind, "exact">>();
			const previous = matches.get(candidate.name);
			if (
				!previous ||
				MATCH_KIND_PRIORITY[candidate.source] < MATCH_KIND_PRIORITY[previous]
			) {
				matches.set(candidate.name, candidate.source);
			}
			alternatives.set(candidate.spelling, matches);
		}
	}
	return { inputs, canonicalNames, alternatives };
}

async function matchDictionaryNames(
	db: DrizzleExecutor,
	names: readonly string[],
): Promise<ReadonlyMap<string, string>> {
	const { inputs, canonicalNames, alternatives } =
		await lookupDictionaryCandidates(db, names);
	const results = new Map<string, string>();
	for (const input of inputs) {
		const canonical = input.canonical.find((name) => canonicalNames.has(name));
		if (canonical) {
			results.set(input.name, canonical);
			continue;
		}
		const matches = new Set(
			[...input.spellings].flatMap((spelling) => [
				...(alternatives.get(spelling)?.keys() ?? []),
			]),
		);
		if (matches.size === 1) {
			const [name] = matches;
			results.set(input.name, name);
		}
	}
	return results;
}

async function resolveDictionaryNames(
	db: DrizzleExecutor,
	names: readonly string[],
): Promise<TagDictionaryResolveResult> {
	const { inputs, canonicalNames, alternatives } =
		await lookupDictionaryCandidates(db, names);
	type PendingResult =
		| {
				kind: "matched";
				name: string;
				matchKind: TagDictionaryResolveMatchKind;
		  }
		| { kind: "ambiguous"; candidates: string[] }
		| { kind: "not_found" };
	const resolvedByInput = new Map<string, PendingResult>();
	const matchedCanonical = new Set<string>();

	for (const input of inputs) {
		const canonical = input.canonical.find((name) => canonicalNames.has(name));
		if (canonical) {
			resolvedByInput.set(input.name, {
				kind: "matched",
				name: canonical,
				matchKind: "exact",
			});
			matchedCanonical.add(canonical);
			continue;
		}
		const candidates = new Map<
			string,
			Exclude<TagDictionaryResolveMatchKind, "exact">
		>();
		for (const spelling of input.spellings) {
			const hits = alternatives.get(spelling);
			if (!hits) continue;
			for (const [name, source] of hits) {
				const previous = candidates.get(name);
				if (
					!previous ||
					MATCH_KIND_PRIORITY[source] < MATCH_KIND_PRIORITY[previous]
				) {
					candidates.set(name, source);
				}
			}
		}
		if (candidates.size === 0) {
			resolvedByInput.set(input.name, { kind: "not_found" });
		} else if (candidates.size === 1) {
			const [[name, matchKind]] = candidates;
			resolvedByInput.set(input.name, { kind: "matched", name, matchKind });
			matchedCanonical.add(name);
		} else {
			resolvedByInput.set(input.name, {
				kind: "ambiguous",
				candidates: [...candidates.keys()].sort(),
			});
		}
	}

	const entries = new Map<string, TagDictionaryResolvedEntry>();
	if (matchedCanonical.size > 0) {
		const rows = await db
			.select({
				name: tags.name,
				category: tags.category,
				postCount: tags.postCount,
				japanese: tags.japanese,
				attributes: attributes.attributes,
			})
			.from(tags)
			.leftJoin(attributes, eq(attributes.name, tags.name))
			.where(inArray(tags.name, [...matchedCanonical]));
		for (const row of rows) {
			entries.set(row.name, {
				name: row.name,
				category: row.category,
				postCount: row.postCount,
				japanese: row.japanese,
				attributes: row.attributes ?? [],
			});
		}
	}

	const results: TagDictionaryResolveItem[] = names.map((input) => {
		const resolved = resolvedByInput.get(input);
		if (!resolved || resolved.kind === "not_found") {
			return { input, status: "not_found" };
		}
		if (resolved.kind === "ambiguous") {
			return { input, status: "ambiguous", candidates: resolved.candidates };
		}
		const entry = entries.get(resolved.name);
		if (!entry) {
			return { input, status: "not_found" };
		}
		return {
			input,
			status: "matched",
			matchKind: resolved.matchKind,
			entry,
		};
	});
	return { results };
}

async function findDictionaryCharacterIps(
	db: DrizzleExecutor,
	names: readonly string[],
): Promise<ReadonlyMap<string, string[]>> {
	const inputPairs = [...new Set(names)]
		.map((input) => ({ input, canonical: canonicalTagName(input) }))
		.filter((pair) => pair.canonical.length > 0);
	const canonicalNames = [...new Set(inputPairs.map((pair) => pair.canonical))];
	const results = new Map<string, string[]>();
	if (!canonicalNames.length) return results;

	const keys = sql`array(select jsonb_array_elements_text(${bindJsonb(canonicalNames)}))`;
	const rows = await db
		.select({
			characterName: characterIps.characterName,
			ipName: characterIps.ipName,
		})
		.from(characterIps)
		.where(sql`${characterIps.characterName} = any(${keys})`)
		.orderBy(characterIps.characterName, characterIps.ipName);

	const byCharacter = new Map<string, string[]>();
	for (const row of rows) {
		const list = byCharacter.get(row.characterName) ?? [];
		list.push(row.ipName);
		byCharacter.set(row.characterName, list);
	}
	for (const { input, canonical } of inputPairs) {
		const ips = byCharacter.get(canonical);
		if (ips?.length) {
			results.set(input, [...ips]);
		}
	}
	return results;
}

async function assertRefreshAttempt(
	db: DrizzleExecutor,
	attempt: { id: string; number: number; claimToken?: string | null },
) {
	const [owner] = await db
		.select({ id: jobs.id })
		.from(jobs)
		.where(
			and(
				eq(jobs.id, attempt.id),
				eq(jobs.attemptCount, attempt.number),
				activeClaim(attempt.claimToken),
				eq(jobs.status, "in_progress"),
				isNull(jobs.cancelRequestedAt),
			),
		)
		.for("update");
	if (!owner) throw new Error("Tag dictionary refresh attempt ended");
}

async function readDictionaryJob(db: DrizzleExecutor) {
	const [job] = await db
		.select({
			id: jobs.id,
			status: jobs.status,
			error: jobs.error,
			updatedAt: jobs.updatedAt,
			// jobClock already stores UTC in this timestamp without a time zone.
			finishedAtUtc: sql<string | null>`to_char(
	${jobs.finishedAt},
	'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
)`,
		})
		.from(jobs)
		.where(eq(jobs.type, TAG_DICTIONARY_JOB))
		.orderBy(
			sql`case when ${jobs.status} in ('pending', 'in_progress') then 0 else 1 end`,
			desc(jobs.updatedAt),
			desc(jobs.id),
		)
		.limit(1);
	return job;
}

export function createTagDictionaryRepository(
	db: (tx?: unknown) => DrizzleExecutor,
): TagDictionaryRepository {
	return {
		status: () =>
			db().transaction(
				async (tx) => {
					const versions = await tx
						.select()
						.from(snapshots)
						.orderBy(snapshots.source);
					const job = await readDictionaryJob(tx);
					return tagDictionaryStatusSchema.assert({
						snapshots: versions.map((row) => ({
							...row,
							installedAt: row.installedAt.toISOString(),
						})),
						job: job
							? {
									id: job.id,
									status: job.status,
									error: job.error?.startsWith(
										"Tag dictionary refresh failed: ",
									)
										? job.error
										: null,
									updatedAt: job.finishedAtUtc ?? job.updatedAt.toISOString(),
								}
							: null,
					});
				},
				{ isolationLevel: "repeatable read", accessMode: "read only" },
			),

		async queueRefresh(options) {
			return db().transaction(async (tx) => {
				await tx.execute(sql`select pg_advisory_xact_lock(621745)`);
				if (options.trigger === "automatic") {
					const last = await readDictionaryJob(tx);
					if (
						!last ||
						last.status === "pending" ||
						last.status === "in_progress"
					)
						return null;
					const cutoff =
						last.status === "completed"
							? options.completedBefore
							: options.retryBefore;
					const finished = last.finishedAtUtc
						? new Date(last.finishedAtUtc)
						: last.updatedAt;
					if (finished > cutoff) return null;
					if (last.status === "cancelled") {
						const [installed] = await tx
							.select({ source: snapshots.source })
							.from(snapshots)
							.limit(1);
						if (!installed) return null;
					}
				}
				const [created] = await tx
					.insert(jobs)
					.values({
						type: TAG_DICTIONARY_JOB,
						payload: { trigger: options.trigger },
					})
					.onConflictDoNothing()
					.returning();
				return created?.id ?? null;
			});
		},

		async search({ query, category, offset }) {
			const term = normalizeTagDictionaryQuery(query);
			const name = canonicalTagName(query);
			const rows = await db()
				.select(summaryFields)
				.from(tags)
				.leftJoin(wiki, eq(wiki.name, tags.name))
				.leftJoin(attributes, eq(attributes.name, tags.name))
				.where(
					and(
						category === undefined ? undefined : eq(tags.category, category),
						query
							? sql`(
						${tags.name} = ${name}
						or (${term} <> '' and strpos(${tags.searchText}, ${term}) > 0)
					)`
							: undefined,
					),
				)
				.orderBy(
					...(query
						? [
								sql`case when ${tags.name} = ${name} then 0
						when starts_with(${tags.name}, ${name}) then 1 else 2 end`,
							]
						: []),
					sql`${tags.postCount} desc nulls last`,
					tags.name,
				)
				.limit(TAG_DICTIONARY_PAGE_SIZE + 1)
				.offset(offset);
			return {
				items: rows.slice(0, TAG_DICTIONARY_PAGE_SIZE).map((row) => ({
					...row,
					wikiNames: row.wikiNames ?? [],
					attributes: row.attributes ?? [],
				})),
				hasMore: rows.length > TAG_DICTIONARY_PAGE_SIZE,
			};
		},

		async detail(name) {
			const [row] = await db()
				.select({
					...summaryFields,
					body: wiki.body,
					wikiUpdatedAt: wiki.updatedAt,
				})
				.from(tags)
				.leftJoin(wiki, eq(wiki.name, tags.name))
				.leftJoin(attributes, eq(attributes.name, tags.name))
				.where(sql`${tags.name} = coalesce(
					(select name from ${tags} where name = ${name}),
					(select min(name) from ${tags}
						where aliases @> jsonb_build_array(${name}::text)
						having count(*) = 1)
				)`);
			return row
				? {
						...row,
						wikiNames: row.wikiNames ?? [],
						attributes: row.attributes ?? [],
						wikiSource: row.wikiUpdatedAt ? "snapshot" : null,
					}
				: null;
		},

		matchNames: (names) => matchDictionaryNames(db(), names),

		resolveNames: (names) => resolveDictionaryNames(db(), names),

		findCharacterIps: (names, tx) => findDictionaryCharacterIps(db(tx), names),

		async listLegacy({ query, offset }) {
			const exec = db();
			const rows = await exec
				.select({ id: libraryTags.id, name: libraryTags.name })
				.from(libraryTags)
				.where(
					and(
						notExists(
							exec
								.select({ name: tags.name })
								.from(tags)
								.where(eq(tags.name, libraryTags.name)),
						),
						query
							? sql`strpos(lower(${libraryTags.name}), ${query.toLowerCase()}) > 0`
							: undefined,
					),
				)
				.orderBy(libraryTags.name)
				.limit(TAG_DICTIONARY_PAGE_SIZE + 1)
				.offset(offset);
			return {
				items: rows.slice(0, TAG_DICTIONARY_PAGE_SIZE),
				hasMore: rows.length > TAG_DICTIONARY_PAGE_SIZE,
			};
		},

		async migrateLegacy({ tagId, sourceName, target }) {
			return db().transaction(async (tx) => {
				await lockTagNames(tx, false);
				const [destination] = await tx
					.select({ name: tags.name })
					.from(tags)
					.where(eq(tags.name, target))
					.for("key share");
				if (!destination) return false;
				const [canonical] = await tx
					.select({ name: tags.name })
					.from(tags)
					.where(eq(tags.name, sourceName));
				return (
					!canonical &&
					(await mergeTag(
						tx,
						{ id: tagId, name: sourceName },
						destination.name,
					))
				);
			});
		},

		async reconcileLegacy(attempt) {
			const exec = db();
			const candidates = await exec
				.select({
					id: libraryTags.id,
					name: libraryTags.name,
					target: sql<string>`min(dictionary.name)`,
				})
				.from(libraryTags)
				.innerJoin(
					sql`(
						select name, jsonb_array_elements_text(aliases) as alias
						from ${tags} where jsonb_array_length(aliases) > 0
					) dictionary`,
					sql`dictionary.alias = ${libraryTags.name}`,
				)
				.where(
					notExists(
						exec
							.select({ name: tags.name })
							.from(tags)
							.where(eq(tags.name, libraryTags.name)),
					),
				)
				.groupBy(libraryTags.id)
				.having(sql`count(distinct dictionary.name) = 1`)
				.orderBy(libraryTags.id);
			for (
				let offset = 0;
				offset < candidates.length;
				offset += LEGACY_MIGRATION_BATCH_SIZE
			) {
				await exec.transaction(async (tx) => {
					await lockTagNames(tx, false);
					await assertRefreshAttempt(tx, attempt);
					for (const candidate of candidates.slice(
						offset,
						offset + LEGACY_MIGRATION_BATCH_SIZE,
					)) {
						await mergeTag(tx, candidate, candidate.target);
					}
					await assertRefreshAttempt(tx, attempt);
				});
			}
		},

		async replace(data, version, attempt) {
			return db().transaction(async (tx) => {
				let count = 0;
				switch (data.source) {
					case "tags":
						await tx.delete(tags);
						for (const rows of data.rows) {
							await tx.insert(tags).values(rows);
							count += rows.length;
						}
						break;
					case "wiki":
						await tx.delete(wiki);
						for await (const rows of data.rows) {
							await tx
								.insert(wiki)
								.values(rows)
								.onConflictDoUpdate({
									target: wiki.name,
									set: {
										body: sql`excluded.body`,
										otherNames: sql`excluded.other_names`,
										updatedAt: sql`excluded.updated_at`,
									},
									setWhere: sql`excluded.updated_at > ${wiki.updatedAt}`,
								});
						}
						count = (await tx.select({ count: countRows() }).from(wiki))[0]
							.count;
						break;
					case "attributes":
						await tx.delete(attributes);
						for await (const rows of data.rows) {
							await tx.insert(attributes).values(rows);
							count += rows.length;
						}
						break;
					case "character_ips": {
						const validCopyrightRows = await tx
							.select({ name: tags.name })
							.from(tags)
							.where(eq(tags.category, 3));
						if (!validCopyrightRows.length) {
							throw new Error(
								"Cannot import character IP mappings before copyright tags are loaded",
							);
						}
						const validCopyrights = new Set(
							validCopyrightRows.map((row) => row.name),
						);
						await tx.delete(characterIps);
						for await (const rows of data.rows) {
							const filtered = rows.filter((row) =>
								validCopyrights.has(row.ipName),
							);
							if (!filtered.length) continue;
							await tx
								.insert(characterIps)
								.values(filtered)
								.onConflictDoNothing();
						}
						count = (
							await tx.select({ count: countRows() }).from(characterIps)
						)[0].count;
						break;
					}
				}
				if (!count) throw new Error("Empty tag dictionary snapshot");
				await assertRefreshAttempt(tx, attempt);
				const snapshot = { version, count, installedAt: new Date() };
				await tx
					.insert(snapshots)
					.values({ source: data.source, ...snapshot })
					.onConflictDoUpdate({ target: snapshots.source, set: snapshot });
				return count;
			});
		},
	};
}
