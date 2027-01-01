import { readMediaAggregate } from "./media-aggregate";
import {
	compareMediaCharacterIps,
	readBatchMediaDetails,
} from "./media-batch-details";
import { readLibraryStatistics } from "./media-statistics";
import {
	readRelatedAnchor,
	readRelatedMedia,
	readRelatedMediaSignals,
	readRelatedTagMatches,
} from "./related-media";
import { createAuthorRepository, mapAuthor } from "./author-repository";
import { assertTagIdsExist, lockTagNames } from "./tag-migration";
import { writePositiveMediaTags } from "./media-tag-edit";
import {
	ResourceConflictError,
	ResourceNotFoundError,
	UnexpectedError,
} from "@solid-imager/core/errors";
import type { Transaction } from "@solid-imager/core/ports";
import {
	type SearchCriterion,
	type SearchGroup,
	type MediaSort,
} from "@solid-imager/core/search";
import {
	type AddMediaRequest,
	type DuplicateGroup,
	type FindDuplicatesRequest,
	type FindDuplicatesResponse,
	type Media,
	type MediaDetails,
	type MediaActivity,
	type MediaGenerationInfo,
	type MediaSearchCursor,
	type MediaSearchRequest,
	type MediaSearchResponse,
	type MediaTag,
	type MediaUrl,
	type UpdateMediaRequest,
	type IMediaRepository,
} from "@solid-imager/core/media";
import { type Author } from "@solid-imager/core/authors";
import type { TagRepository as TagRepositoryType } from "@solid-imager/core/tags";
import { isMediaStatus, isTagType } from "@solid-imager/core/utils";
import {
	type AnyColumn,
	getColumns,
	and,
	asc,
	desc,
	eq,
	exists,
	gt,
	gte,
	type InferSelectModel,
	ilike,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	ne,
	not,
	notInArray,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import {
	authors,
	characterIps,
	characters,
	ips,
	mediaAuthors,
	mediaCharacters,
	mediaDetails,
	mediaGenerationInfo,
	mediaIps,
	mediaProjects,
	mediaRegions,
	medias,
	mediaTags,
	mediaUrls,
	type NewMedia,
	projects,
	regionLinks,
	tagBitmaps,
	tagMediaCounts,
	tagNameRedirects,
	tags,
	viewHistory,
} from "../schema";
import type { DrizzleExecutor } from "../types";

// ============================================================================
// Types
// ============================================================================

type DbMedia = InferSelectModel<typeof medias>;
type DbMediaUrl = InferSelectModel<typeof mediaUrls>;
type CriterionValue = SearchCriterion["value"];

type MediaWithRelations = InferSelectModel<typeof medias> & {
	details: typeof mediaDetails.$inferSelect | null;
	tags: (InferSelectModel<typeof mediaTags> & {
		tag: InferSelectModel<typeof tags>;
	})[];
	generationInfo: InferSelectModel<typeof mediaGenerationInfo> | null;
	authors: (InferSelectModel<typeof authors> & {
		accounts: InferSelectModel<typeof import("../schema").authorAccounts>[];
	})[];
	urls: InferSelectModel<typeof mediaUrls>[];
	characters: (InferSelectModel<typeof mediaCharacters> & {
		character: InferSelectModel<typeof characters> & {
			ipLinks: (InferSelectModel<typeof characterIps> & {
				ip: InferSelectModel<typeof ips>;
			})[];
		};
	})[];
	ips: (InferSelectModel<typeof mediaIps> & {
		ip: InferSelectModel<typeof ips>;
	})[];
};

const DEFAULT_LIMIT = 100;
const DEFAULT_OFFSET = 0;

// ============================================================================
// Mapping Functions
// ============================================================================

function mapToMedia(dbMedia: DbMedia): Media {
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

function mapToMediaUrl(dbUrl: DbMediaUrl): MediaUrl {
	return {
		id: dbUrl.id,
		mediaId: dbUrl.mediaId,
		url: dbUrl.url,
		createdAt: dbUrl.createdAt,
		updatedAt: dbUrl.updatedAt,
	};
}

function mapActivity(
	row: typeof mediaDetails.$inferSelect | null,
): MediaActivity {
	return {
		rating: row?.rating ?? 0,
		favorite: row?.favorite ?? false,
		viewCount: row?.viewCount ?? 0,
		// Older detail rows use the Unix epoch to mean "never viewed".
		lastViewedAt: row?.lastViewedAt?.getTime() ? row.lastViewedAt : null,
	};
}

function mapToMediaDetails(row: MediaWithRelations): MediaDetails {
	return {
		...mapToMedia(row),
		activity: mapActivity(row.details),
		tags: row.tags.map((mt) => ({
			...mt.tag,
			type: mt.tagType,
			source: mt.source,
			confidence: mt.confidence,
		})),
		generationInfo: row.generationInfo
			? {
					...row.generationInfo,
					aiGenerated: row.generationInfo.aiGenerated ?? false,
					modelName: row.generationInfo.modelName ?? "",
					seed: row.generationInfo.seed ?? -1,
					cfgScale: row.generationInfo.cfgScale ?? 0,
					steps: row.generationInfo.steps ?? 0,
				}
			: null,
		authors: row.authors.map((author) => mapAuthor(author, author.accounts)),
		urls: row.urls.map(mapToMediaUrl),
		characters: row.characters.map(
			({ character: { ipLinks, ...character }, confidence, source }) => ({
				...character,
				confidence,
				linkSource: source,
				ips: ipLinks
					.map((link) => ({
						id: link.ip.id,
						name: link.ip.name,
						linkSource: link.source,
					}))
					.sort(compareMediaCharacterIps),
			}),
		),
		ips: row.ips.map((mi) => ({
			...mi.ip,
			confidence: mi.confidence,
			linkSource: mi.source,
		})),
	};
}

// ============================================================================
// Query Builder Helper Factories (closed over getExecutor)
// ============================================================================

function escapeLikePattern(value: string): string {
	return value.replace(/[%_\\]/g, (char) => `\\${char}`);
}

function getColumnForTarget(target: string): AnyColumn | undefined {
	switch (target) {
		case "fileName":
			return medias.fileName;
		case "filePath":
			return medias.filePath;
		case "description":
			return medias.description;
		case "mediaType":
			return medias.mediaType;
		case "width":
			return medias.width;
		case "height":
			return medias.height;
		case "fileSize":
			return medias.fileSize;
		case "createdAt":
			return medias.createdAt;
		case "rating":
			return mediaDetails.rating;
		case "favorite":
			return mediaDetails.favorite;
		case "viewCount":
			return mediaDetails.viewCount;
		case "aiGenerated":
			return mediaGenerationInfo.aiGenerated;
		default:
			return;
	}
}

type ParsedTimestampInput =
	| { kind: "day"; start: Date; nextDay: Date }
	| { kind: "instant"; date: Date };

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseTimestampInput(value: unknown): ParsedTimestampInput | undefined {
	if (value instanceof Date) {
		return Number.isNaN(value.getTime())
			? undefined
			: { kind: "instant", date: value };
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return undefined;
		const parsed = new Date(value);
		return Number.isNaN(parsed.getTime())
			? undefined
			: { kind: "instant", date: parsed };
	}
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	if (!trimmed) {
		return undefined;
	}
	const dayMatch = DATE_ONLY_PATTERN.exec(trimmed);
	if (dayMatch) {
		const year = Number(dayMatch[1]);
		const month = Number(dayMatch[2]);
		const day = Number(dayMatch[3]);
		const start = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
		if (
			start.getUTCFullYear() !== year ||
			start.getUTCMonth() !== month - 1 ||
			start.getUTCDate() !== day
		) {
			return undefined;
		}
		const nextDay = new Date(Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0));
		return { kind: "day", start, nextDay };
	}
	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime())
		? undefined
		: { kind: "instant", date: parsed };
}

function buildTimestampExactMatch(
	column: SQLWrapper,
	parsed: ParsedTimestampInput,
): SQL | undefined {
	if (parsed.kind === "day") {
		return and(gte(column, parsed.start), lt(column, parsed.nextDay));
	}
	return eq(column, parsed.date);
}

/**
 * Builds a Drizzle SQL predicate for timestamp columns such as `medias.createdAt`
 * without passing raw strings or numbers into Drizzle's `Date.toISOString()` serializer.
 * Calendar dates (YYYY-MM-DD) denote UTC days, independent of the server timezone.
 */
export function buildTimestampCondition(
	column: SQLWrapper,
	operator: string,
	value: CriterionValue | Date,
): SQL | undefined {
	if (operator === "isEmpty") {
		return isNull(column);
	}
	if (operator === "isNotEmpty") {
		return isNotNull(column);
	}
	if (value === null) {
		return operator === "equals" ? isNull(column) : undefined;
	}
	if (typeof value === "boolean") {
		return undefined;
	}

	if (operator === "in" || operator === "notIn") {
		if (!Array.isArray(value)) return undefined;
		const itemConditions = value
			.map(parseTimestampInput)
			.filter((parsed): parsed is ParsedTimestampInput => parsed !== undefined)
			.map((parsed) => buildTimestampExactMatch(column, parsed))
			.filter((condition): condition is SQL => condition !== undefined);
		if (itemConditions.length === 0) return undefined;
		const combined =
			itemConditions.length === 1 ? itemConditions[0] : or(...itemConditions);
		if (!combined) return undefined;
		return operator === "notIn" ? not(combined) : combined;
	}

	if (Array.isArray(value)) {
		return undefined;
	}

	const parsed = parseTimestampInput(value);
	if (!parsed) {
		return undefined;
	}

	if (parsed.kind === "day") {
		switch (operator) {
			case "equals":
				return buildTimestampExactMatch(column, parsed);
			case "gt":
				return gte(column, parsed.nextDay);
			case "gte":
				return gte(column, parsed.start);
			case "lt":
				return lt(column, parsed.start);
			case "lte":
				return lt(column, parsed.nextDay);
			default:
				return undefined;
		}
	}

	switch (operator) {
		case "equals":
			return eq(column, parsed.date);
		case "gt":
			return gt(column, parsed.date);
		case "gte":
			return gte(column, parsed.date);
		case "lt":
			return lt(column, parsed.date);
		case "lte":
			return lte(column, parsed.date);
		default:
			return undefined;
	}
}

function buildValueCondition(
	column: SQLWrapper,
	operator: string,
	value: CriterionValue,
): SQL | undefined {
	if (value === null && operator === "equals") {
		return isNull(column);
	}
	if (value === null && operator !== "isEmpty" && operator !== "isNotEmpty") {
		return;
	}

	switch (operator) {
		case "equals":
			return eq(column, value);
		case "contains":
			return ilike(column.getSQL(), `%${escapeLikePattern(String(value))}%`);
		case "startsWith":
			return ilike(column.getSQL(), `${escapeLikePattern(String(value))}%`);
		case "endsWith":
			return ilike(column.getSQL(), `%${escapeLikePattern(String(value))}`);
		case "gt":
			return gt(column, value);
		case "gte":
			return gte(column, value);
		case "lt":
			return lt(column, value);
		case "lte":
			return lte(column, value);
		case "in":
			return Array.isArray(value) ? inArray(column, value) : undefined;
		case "notIn":
			return Array.isArray(value) ? notInArray(column, value) : undefined;
		case "isEmpty":
			return isNull(column);
		case "isNotEmpty":
			return isNotNull(column);
		default:
			return;
	}
}

function makeBuildKeywordCondition(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
) {
	return (node: SearchCriterion): SQL | undefined => {
		const pattern = `%${escapeLikePattern(String(node.value))}%`;
		const client = getExecutor();
		const textMatches = client
			.select({ id: medias.id })
			.from(medias)
			.where(
				or(
					ilike(medias.fileName, pattern),
					ilike(medias.filePath, pattern),
					ilike(medias.description, pattern),
				),
			);
		const promptMatches = client
			.select({ id: mediaGenerationInfo.mediaId })
			.from(mediaGenerationInfo)
			.where(ilike(mediaGenerationInfo.prompt, pattern));
		const condition = inArray(medias.id, textMatches.unionAll(promptMatches));
		return node.negate ? not(condition) : condition;
	};
}

const registeredRegionLink = () =>
	and(
		eq(mediaRegions.mediaId, medias.id),
		ne(mediaRegions.kind, "full"),
		eq(mediaRegions.state, "registered"),
		eq(mediaRegions.sourceModifiedAt, medias.modifiedAt),
		ne(regionLinks.origin, "rejected"),
	);

// Rank search names, not individual IDs: a redirect and a current name may
// overlap. Stored counts are ordering hints only (they exclude region hits).
function intersectTagMatches(client: DrizzleExecutor, names: string[]) {
	const links = (position: number) => sql`
		select direct.media_id from ranked
		cross join lateral (
			select ${mediaTags.mediaId} from ${mediaTags}
			where ${mediaTags.tagId} = ranked.id offset 0
		) direct
		where ranked.pos = ${position}
		union all
		select media_id from regional where pos = ${position}`;

	// Build the membership hash from the smallest set. IS TRUE prevents a
	// semi-join that sorts or aggregates the larger input before filtering.
	let candidates = links(1);
	for (let position = 2; position <= names.length; position++) {
		candidates = sql`
			select media_id from (${links(position)}) next_tag
			where (next_tag.media_id in (${candidates})) is true`;
	}
	// Missing names leave the last rank empty. UNION resolves duplicate
	// aliases, while DISTINCT handles both polarities and overlapping regions.
	const ids = sql`(
		with resolved as (
			select ${tags.name}, ${tags.id} from ${tags} where ${inArray(tags.name, names)}
			union
			select ${tagNameRedirects.name}, ${tagNameRedirects.tagId} from ${tagNameRedirects}
			where ${inArray(tagNameRedirects.name, names)}
		), ranked as (
			select id, dense_rank() over (order by weight, name) as pos from (
				select resolved.id, resolved.name,
					sum(coalesce(${tagMediaCounts.mediaCount}, 0)) over (partition by resolved.name) as weight
				from resolved left join ${tagMediaCounts} on ${tagMediaCounts.tagId} = resolved.id
			) weighted
		), regional as (
			select ${mediaRegions.mediaId}, ranked.pos from ${mediaRegions}
			inner join ${regionLinks} on ${regionLinks.regionId} = ${mediaRegions.id}
			inner join ${medias} on ${registeredRegionLink()}
			inner join ranked on ranked.id = ${regionLinks.tagId}
		)
		${candidates}
	) candidates`;
	return client
		.selectDistinct({
			mediaId: sql<string>`candidates.media_id`.as("media_id"),
		})
		.from(ids)
		.as("matched_media");
}

// A block represents 4096 immutable media slots. No rows means "use the
// relational path"; a zero block is a valid (possibly empty) intersection.
function tagBitmapSearch(
	client: DrizzleExecutor,
	names: string[],
	all: boolean,
) {
	const bits = all
		? sql`case when count(*) = ${names.length} then bit_and(bits) else B'0'::bit(4096) end`
		: sql`bit_or(bits)`;
	// Only direct, unambiguous names are represented. Recheck eligibility
	// in the same snapshot as the count and page, including on cursor reads.
	const blocks = client.$with("bitmap_hits").as(
		client.select({
			blockNo: sql<number>`block_no`.as("block_no"),
			bits: sql<string>`bits`.as("bits"),
		}).from(sql`(
			with eligible as (
				select ${tags.id} from ${tags}
				where ${inArray(tags.name, names)}
				and exists (select from ${tagBitmaps} where ${tagBitmaps.tagId} = ${tags.id})
				and not exists (select from ${tagNameRedirects} where ${tagNameRedirects.name} = ${tags.name})
				and not exists (select from ${regionLinks} where ${regionLinks.tagId} = ${tags.id})
			)
			select block_no, ${bits} as bits from ${tagBitmaps}
			where tag_id in (select id from eligible)
			and (select count(*) from eligible) = ${names.length}
			group by block_no
		) bitmap_result`),
	);
	const contains = (
		fallback: SQL,
	) => sql`case when exists (select from ${blocks})
		then exists (select from ${blocks}
			where block_no = ${medias.bitmapSlot} / 4096
			and get_bit(bits, (${medias.bitmapSlot} % 4096)::int) = 1 offset 0)
		else ${fallback} end`;
	const totals = (fallback: SQL) =>
		client
			.select({
				total: sql<number>`coalesce(sum(bit_count(bits)), (${fallback}))`
					.mapWith(Number)
					.as("total"),
			})
			.from(blocks)
			.as("totals");
	return { blocks, contains, totals };
}

// Only flat, positive tag groups without provenance filters can use this set operation directly.
function exactTagNames(group: SearchGroup) {
	if (group.negate || !group.children.length) return;
	const names = new Set<string>();
	for (const node of group.children) {
		if (
			node.type !== "criterion" ||
			node.negate ||
			node.target !== "tag" ||
			node.operator !== "equals" ||
			typeof node.value !== "string" ||
			node.sources !== undefined
		)
			return;
		names.add(node.value);
	}
	return [...names];
}

function exactTagMatches(
	client: DrizzleExecutor,
	names: string[],
	all: boolean,
) {
	if (all && names.length > 1) {
		return {
			matches: intersectTagMatches(client, names),
			single: undefined,
		};
	}
	const sets = Array.from(names, (name) => {
		const ids = client
			.select({ id: tags.id })
			.from(tags)
			.where(eq(tags.name, name))
			.unionAll(
				client
					.select({ id: tagNameRedirects.tagId })
					.from(tagNameRedirects)
					.where(eq(tagNameRedirects.name, name)),
			);
		// Resolve the name first. OFFSET 0 keeps PostgreSQL from flattening the
		// correlated lookup into a hash join that scans unrelated tag links.
		const chosen = ids.as("chosen_tag");
		const links = client
			.select({ mediaId: mediaTags.mediaId })
			.from(mediaTags)
			.where(eq(mediaTags.tagId, chosen.id))
			.offset(0)
			.as("tag_links");
		const direct = client
			.select({ mediaId: links.mediaId })
			.from(chosen)
			.crossJoinLateral(links);
		const regions = client
			.select({ mediaId: mediaRegions.mediaId })
			.from(mediaRegions)
			.innerJoin(regionLinks, eq(regionLinks.regionId, mediaRegions.id))
			.innerJoin(medias, registeredRegionLink())
			.where(inArray(regionLinks.tagId, ids));
		// For a common tag, probe the media/tag key for just the rows needed
		// by LIMIT instead of hashing the entire match set a second time.
		const probe = () =>
			or(
				exists(
					client
						.select({ id: mediaTags.mediaId })
						.from(mediaTags)
						.where(
							and(
								eq(mediaTags.mediaId, medias.id),
								inArray(mediaTags.tagId, ids),
							),
						)
						.offset(0),
				),
				inArray(medias.id, regions),
			);
		// A region may add a match but must never double-count a direct link.
		// A current name and a redirect can resolve to different tags. Their
		// overlap is unknown, so use the original distinct count in that case.
		const storedTotal = (fallback: SQL) => {
			const regional = regions.as("regional");
			const extra = client
				.select({
					n: sql`count(distinct ${regional.mediaId})`,
				})
				.from(regional).where(sql`not exists (
				select 1 from ${mediaTags}
				where ${mediaTags.mediaId} = ${regional.mediaId}
				and ${inArray(mediaTags.tagId, ids)}
				offset 0
			)`);
			return client
				.select({
					total: sql<number>`case when count(distinct ${chosen.id}) > 1
					then (${fallback})
					else coalesce(max(${tagMediaCounts.mediaCount}), 0) + (${extra})
				end`
						.mapWith(Number)
						.as("total"),
				})
				.from(chosen)
				.leftJoin(tagMediaCounts, eq(tagMediaCounts.tagId, chosen.id));
		};
		return { matches: direct.unionAll(regions), probe, storedTotal };
	});
	const matches = sets
		.map((set) => set.matches)
		.reduce((left, right) => left.union(right))
		.as("matched_media");
	// DISTINCT and UNION already remove duplicates for multiple names.
	return {
		matches,
		single: names.length === 1 ? sets[0] : undefined,
	};
}

function buildLinkSourceCondition(
	column: AnyColumn,
	sources: string[] | undefined,
): SQL | undefined {
	if (sources === undefined) return undefined;
	if (sources.length === 0) return sql`false`;
	return inArray(column, sources);
}

function makeBuildRelationQuery(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
) {
	return (
		target: "tag" | "project" | "ip" | "character" | "author",
		operator: SearchCriterion["operator"],
		value: CriterionValue,
		negate: boolean,
		sources?: string[],
	): SQL | undefined => {
		let subquery: SQL | undefined;

		switch (target) {
			case "tag":
				{
					const match = buildValueCondition(tags.name, operator, value);
					const redirectOperator = operator === "notIn" ? "in" : operator;
					const oldNameMatch = [
						"equals",
						"contains",
						"startsWith",
						"endsWith",
						"in",
					].includes(redirectOperator)
						? buildValueCondition(
								tagNameRedirects.name,
								redirectOperator,
								value,
							)
						: undefined;
					const renamed = oldNameMatch
						? inArray(
								tags.id,
								getExecutor()
									.select({ id: tagNameRedirects.tagId })
									.from(tagNameRedirects)
									.where(oldNameMatch),
							)
						: undefined;
					const tagPredicate =
						operator === "notIn" && renamed
							? and(match, not(renamed))
							: or(match, renamed);
					const sourceFilter = buildLinkSourceCondition(
						mediaTags.source,
						sources,
					);
					const mediaMatch = exists(
						getExecutor()
							.select({ id: mediaTags.mediaId })
							.from(mediaTags)
							.innerJoin(tags, eq(mediaTags.tagId, tags.id))
							.where(
								and(
									eq(mediaTags.mediaId, medias.id),
									tagPredicate,
									sourceFilter,
								),
							),
					);
					const regionMatch = exists(
						getExecutor()
							.select({ id: mediaRegions.mediaId })
							.from(mediaRegions)
							.innerJoin(regionLinks, eq(regionLinks.regionId, mediaRegions.id))
							.innerJoin(tags, eq(regionLinks.tagId, tags.id))
							.where(and(registeredRegionLink(), tagPredicate)),
					);
					// Region links do not carry media-level `source` provenance.
					subquery =
						sources !== undefined ? mediaMatch : or(mediaMatch, regionMatch);
				}
				break;
			case "project": {
				const valueMatch = buildValueCondition(projects.name, operator, value);
				const mediaMatch = exists(
					getExecutor()
						.select({ id: mediaProjects.mediaId })
						.from(mediaProjects)
						.innerJoin(projects, eq(mediaProjects.projectId, projects.id))
						.where(and(eq(mediaProjects.mediaId, medias.id), valueMatch)),
				);
				const regionMatch = exists(
					getExecutor()
						.select({ id: mediaRegions.mediaId })
						.from(mediaRegions)
						.innerJoin(regionLinks, eq(regionLinks.regionId, mediaRegions.id))
						.innerJoin(projects, eq(regionLinks.projectId, projects.id))
						.where(and(registeredRegionLink(), valueMatch)),
				);
				subquery = or(mediaMatch, regionMatch);
				break;
			}
			case "ip": {
				const valueMatch = buildValueCondition(ips.name, operator, value);
				const sourceFilter = buildLinkSourceCondition(mediaIps.source, sources);
				const mediaMatch = exists(
					getExecutor()
						.select({ id: mediaIps.mediaId })
						.from(mediaIps)
						.innerJoin(ips, eq(mediaIps.ipId, ips.id))
						.where(
							and(eq(mediaIps.mediaId, medias.id), valueMatch, sourceFilter),
						),
				);
				const regionMatch = exists(
					getExecutor()
						.select({ id: mediaRegions.mediaId })
						.from(mediaRegions)
						.innerJoin(regionLinks, eq(regionLinks.regionId, mediaRegions.id))
						.innerJoin(ips, eq(regionLinks.ipId, ips.id))
						.where(and(registeredRegionLink(), valueMatch)),
				);
				subquery =
					sources !== undefined ? mediaMatch : or(mediaMatch, regionMatch);
				break;
			}
			case "character": {
				const valueMatch = buildValueCondition(
					characters.name,
					operator,
					value,
				);
				const sourceFilter = buildLinkSourceCondition(
					mediaCharacters.source,
					sources,
				);
				const mediaMatch = exists(
					getExecutor()
						.select({ id: mediaCharacters.mediaId })
						.from(mediaCharacters)
						.innerJoin(
							characters,
							eq(mediaCharacters.characterId, characters.id),
						)
						.where(
							and(
								eq(mediaCharacters.mediaId, medias.id),
								valueMatch,
								sourceFilter,
							),
						),
				);
				const regionMatch = exists(
					getExecutor()
						.select({ id: mediaRegions.mediaId })
						.from(mediaRegions)
						.innerJoin(regionLinks, eq(regionLinks.regionId, mediaRegions.id))
						.innerJoin(characters, eq(regionLinks.characterId, characters.id))
						.where(and(registeredRegionLink(), valueMatch)),
				);
				subquery =
					sources !== undefined ? mediaMatch : or(mediaMatch, regionMatch);
				break;
			}
			case "author": {
				const valueMatch = buildValueCondition(authors.name, operator, value);
				const mediaMatch = exists(
					getExecutor()
						.select({ id: mediaAuthors.mediaId })
						.from(mediaAuthors)
						.innerJoin(authors, eq(mediaAuthors.authorId, authors.id))
						.where(and(eq(mediaAuthors.mediaId, medias.id), valueMatch)),
				);
				const regionMatch = exists(
					getExecutor()
						.select({ id: mediaRegions.mediaId })
						.from(mediaRegions)
						.innerJoin(regionLinks, eq(regionLinks.regionId, mediaRegions.id))
						.innerJoin(authors, eq(regionLinks.authorId, authors.id))
						.where(and(registeredRegionLink(), valueMatch)),
				);
				subquery = or(mediaMatch, regionMatch);
				break;
			}
			default:
				return;
		}

		if (!subquery) {
			return;
		}

		return negate ? not(subquery) : subquery;
	};
}

function buildDetailsQuery(
	client: DrizzleExecutor,
	node: SearchCriterion,
): SQL | undefined {
	const column = getColumnForTarget(node.target);
	if (!column) return;
	const fallback = node.target === "favorite" ? sql`false` : sql`0`;
	const condition = buildValueCondition(column, node.operator, node.value);
	const fallbackCondition = buildValueCondition(
		fallback,
		node.operator,
		node.value,
	);
	if (!condition || !fallbackCondition) return;

	const details = () =>
		client.select({ id: mediaDetails.mediaId }).from(mediaDetails);
	const matchingMedia = details().where(
		and(isNotNull(column), node.negate ? not(condition) : condition),
	);
	const definedMedia = details().where(isNotNull(column));
	// Missing rows and NULL values have the same default. PostgreSQL can fold
	// away the fallback branch for predicates that reject that default.
	return or(
		inArray(medias.id, matchingMedia),
		and(
			node.negate ? not(fallbackCondition) : fallbackCondition,
			notInArray(medias.id, definedMedia),
		),
	);
}

function makeBuildGenerationInfoQuery(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
) {
	return (
		_target: string,
		operator: string,
		value: CriterionValue,
		negate?: boolean,
	): SQL | undefined => {
		const column = mediaGenerationInfo.aiGenerated;
		const condition = exists(
			getExecutor()
				.select({ one: sql`1` })
				.from(mediaGenerationInfo)
				.where(
					and(
						eq(mediaGenerationInfo.mediaId, medias.id),
						buildValueCondition(column, operator, value),
					),
				),
		);

		if (!condition) {
			return;
		}
		return negate ? not(condition) : condition;
	};
}

function makeBuildCriterionQuery(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
) {
	const buildKeywordCondition = makeBuildKeywordCondition(getExecutor);
	const buildRelationQuery = makeBuildRelationQuery(getExecutor);
	const buildGenerationInfoQuery = makeBuildGenerationInfoQuery(getExecutor);

	return (node: SearchCriterion): SQL | undefined => {
		const { target } = node;

		if (target === "keyword") {
			return buildKeywordCondition(node);
		}

		const relationalTargets = ["tag", "project", "ip", "character", "author"];
		if (relationalTargets.includes(target)) {
			return buildRelationQuery(
				target as "tag" | "project" | "ip" | "character" | "author",
				node.operator,
				node.value,
				node.negate ?? false,
				node.sources,
			);
		}

		if (target === "folder") {
			if (typeof node.value !== "string") {
				return;
			}
			const folderPath = node.value.endsWith("/")
				? node.value
				: `${node.value}/`;
			const pattern = `${escapeLikePattern(folderPath)}%`;
			const condition = ilike(medias.filePath, pattern);
			return node.negate ? not(condition) : condition;
		}

		if (["rating", "favorite", "viewCount"].includes(target)) {
			return buildDetailsQuery(getExecutor(), node);
		}

		if (target === "aiGenerated") {
			return buildGenerationInfoQuery(
				target,
				node.operator,
				node.value,
				node.negate ?? false,
			);
		}

		return buildStandardQuery(
			target,
			node.operator,
			node.value,
			node.negate ?? false,
		);
	};
}

function buildStandardQuery(
	target: string,
	operator: string,
	value: CriterionValue,
	negate?: boolean,
): SQL | undefined {
	const column = getColumnForTarget(target);
	if (!column) {
		return;
	}

	const condition =
		target === "createdAt"
			? buildTimestampCondition(column, operator, value)
			: buildValueCondition(column, operator, value);
	if (!condition) {
		return;
	}

	return negate ? not(condition) : condition;
}

function makeBuildSearchQuery(getExecutor: (tx?: unknown) => DrizzleExecutor) {
	const buildCriterionQuery = makeBuildCriterionQuery(getExecutor);

	const buildSearchQueryInner = (
		node: SearchGroup | SearchCriterion,
		depth = 0,
	): SQL | undefined => {
		const MaxDepth = 10;
		if (depth > MaxDepth) {
			throw new Error(`Search condition nesting too deep (max ${MaxDepth})`);
		}

		if (node.type === "group") {
			const children: (SearchGroup | SearchCriterion)[] = node.children;
			const conditions = children
				.map((child) => buildSearchQueryInner(child, depth + 1))
				.filter((c): c is SQL => c !== undefined);

			if (conditions.length === 0) {
				return;
			}

			const combined =
				node.operator === "and" ? and(...conditions) : or(...conditions);

			if (!combined) {
				return;
			}

			return node.negate ? not(combined) : combined;
		}

		return buildCriterionQuery(node);
	};

	return buildSearchQueryInner;
}

/**
 * Builds the SQL WHERE predicate used by `media.search` so aggregation (#1054)
 * and scoped exports (#1057) match the exact same media set.
 */
export function buildMediaSearchWhere(
	client: DrizzleExecutor,
	options: {
		mediaSourceId?: string | null;
		condition?: SearchGroup;
	},
): SQL | undefined {
	const source = options.mediaSourceId
		? eq(medias.mediaSourceId, options.mediaSourceId)
		: undefined;
	const buildSearchQuery = makeBuildSearchQuery(() => client);
	return and(source, options.condition && buildSearchQuery(options.condition));
}

function getSearchSortColumn(sort: MediaSort | undefined): SQLWrapper {
	switch (sort) {
		case "modifiedAt":
			return medias.modifiedAt;
		case "indexedAt":
			return medias.indexedAt;
		case "name":
			return medias.fileName;
		case "size":
			return medias.fileSize;
		case "resolution":
			return sql`(${medias.width}::bigint * ${medias.height})`;
		case "rating":
			return sql`coalesce(${mediaDetails.rating}, 0)`;
		case "viewCount":
			return sql`coalesce(${mediaDetails.viewCount}, 0)`;
		default:
			return medias.createdAt;
	}
}

function isDateSort(sort: MediaSort | undefined) {
	return (
		!sort || sort === "date" || sort === "modifiedAt" || sort === "indexedAt"
	);
}

function searchCursorCondition(
	column: SQLWrapper,
	params: MediaSearchRequest,
	cursor: MediaSearchCursor,
) {
	const ascending = params.order === "asc";
	const nextId = ascending
		? gt(medias.id, cursor.id)
		: lt(medias.id, cursor.id);
	if (cursor.value === null) {
		const sameValue = and(isNull(column), nextId);
		return ascending ? sameValue : or(sameValue, isNotNull(column));
	}
	const comparison = ascending ? sql`>` : sql`<`;
	const value = isDateSort(params.sort)
		? sql`${cursor.value}::timestamp`
		: params.sort === "name"
			? sql`${cursor.value}::text`
			: params.sort === "size" || params.sort === "resolution"
				? sql`${cursor.value}::bigint`
				: sql`${cursor.value}::integer`;
	const seek = sql`(${column}, ${medias.id}) ${comparison} (${value}, ${cursor.id}::uuid)`;
	return params.sort === "size" && ascending ? or(seek, isNull(column)) : seek;
}

// For 32-row pages on dense tag sets, building IDs won at 5,882 hits,
// but scanning in sort order won at 33,334. This is a cost hint only.
const TAG_CURSOR_MATCH_LIMIT = 10_000;

function makeExecuteSearch(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
	jitDisabled: boolean,
) {
	return async (
		params: MediaSearchRequest,
		mediaSourceId?: string,
		tx?: Transaction,
	): Promise<MediaSearchResponse> => {
		const client = getExecutor(tx);
		// Optimized sort: Join only if sorting by detail fields
		const needsDetailsJoin = ["rating", "viewCount"].includes(
			params.sort ?? "",
		);

		const column = getSearchSortColumn(params.sort);
		const direction = params.order === "asc" ? asc : desc;
		const orderBy = [direction(column), direction(medias.id)];
		const limit = params.limit ?? DEFAULT_LIMIT;
		const cursorMode = params.pagination === "cursor";
		const cursor = cursorMode ? params.cursor : undefined;
		const cursorValue = isDateSort(params.sort)
			? sql<string>`to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`
			: sql<string | null>`${column}::text`;
		const names = params.condition && exactTagNames(params.condition);
		const all = params.condition?.operator === "and";
		const tagSearch =
			names && (!cursor || cursor.total <= TAG_CURSOR_MATCH_LIMIT)
				? exactTagMatches(client, names, all)
				: undefined;
		const bitmap =
			names && names.length > 1 && !mediaSourceId
				? tagBitmapSearch(client, names, all)
				: undefined;
		// A first page without rows has total zero. For later offsets an
		// empty page cannot tell us the total, and cursors already carry it.
		const countKeywordMatches =
			!cursor &&
			(cursorMode || !params.offset) &&
			params.condition?.children.some(
				(child) => child.type === "criterion" && child.target === "keyword",
			);
		const page = (bitmap && cursor ? client.with(bitmap.blocks) : client)
			.select({
				media: { ...getColumns(medias) },
				...(countKeywordMatches && {
					matchCount: sql<number>`count(*) over ()`
						.mapWith(Number)
						.as("match_count"),
				}),
				cursorValue: (cursorMode ? cursorValue : sql<null>`null`).as(
					"cursor_value",
				),
				...(tagSearch &&
					!cursor && { sortValue: sql`${column}`.as("sort_value") }),
			})
			.from(medias)
			.$dynamic();
		const query = needsDetailsJoin
			? page.leftJoin(mediaDetails, eq(mediaDetails.mediaId, medias.id))
			: page;
		const readPage = (where: SQL | undefined) =>
			query
				.where(where)
				.orderBy(...orderBy)
				.limit(cursorMode ? limit + 1 : limit)
				.offset(cursorMode ? 0 : (params.offset ?? DEFAULT_OFFSET));
		const source = mediaSourceId
			? eq(medias.mediaSourceId, mediaSourceId)
			: undefined;
		const count = client.select({
			total: sql<number>`count(*)`.mapWith(Number).as("total"),
		});
		let rows: { media: DbMedia; cursorValue: string | null }[];
		let total: number;
		if (cursor && tagSearch) {
			// Membership ignores duplicate links. Keep the source and seek predicates
			// on the ordered media scan and reuse the first page's total.
			const { matches } = tagSearch;
			const ids = client.select({ mediaId: matches.mediaId }).from(matches);
			const member = inArray(medias.id, ids);
			const membership = sql`(${member}) is true`;
			rows = await readPage(
				and(
					source,
					searchCursorCondition(column, params, cursor),
					bitmap ? bitmap.contains(membership) : membership,
				),
			);
			total = cursor.total;
		} else if (tagSearch) {
			const { matches, single } = tagSearch;
			const ids = client.select({ mediaId: matches.mediaId }).from(matches);
			// Both consumers read the same CTE within one statement and snapshot.
			const matched = client
				.$with("matched_ids")
				.as(
					source
						? ids
								.innerJoin(medias, eq(medias.id, matches.mediaId))
								.where(source)
						: ids,
				);
			// IN ignores repeated IDs, so only the single-tag count needs DISTINCT.
			const exactCount = (
				single
					? client.select({
							total: sql<number>`count(distinct ${matched.mediaId})`
								.mapWith(Number)
								.as("total"),
						})
					: count
			).from(matched);
			const totals = bitmap
				? bitmap.totals(exactCount.getSQL())
				: (single && !source
						? single.storedTotal(exactCount.getSQL())
						: exactCount
					).as("totals");
			// IS TRUE keeps membership as a filter on the ordered scan, avoiding a
			// join and sort of all matches before LIMIT. Skip the scan for zero hits.
			const member = inArray(medias.id, client.select().from(matched));
			const membership = sql`(${member}) is true`;
			const boundedTagPage =
				single &&
				!source &&
				(!params.sort || params.sort === "date") &&
				limit <= 100 &&
				!params.offset;
			const pageFilter = bitmap
				? bitmap.contains(membership)
				: boundedTagPage
					? sql`case when ${totals.total} > ${TAG_CURSOR_MATCH_LIMIT} then ${single.probe()} else ${membership} end`
					: membership;
			const slice = readPage(and(gt(totals.total, 0), pageFilter)).as("slice");
			// Preserve the count when OFFSET goes past the last matching row.
			const readMatches = (executor: DrizzleExecutor) =>
				executor
					.with(matched, ...(bitmap ? [bitmap.blocks] : []))
					.select({
						total: totals.total,
						media: slice.media,
						cursorValue: slice.cursorValue,
					})
					.from(totals)
					.leftJoinLateral(slice, sql`true`)
					.orderBy(
						direction(sql.identifier("sort_value")),
						direction(slice.media.id),
					);
			// PostgreSQL may spend hundreds of milliseconds compiling this bounded
			// tag probe when session JIT is on. Skip the local transaction wrapper
			// when the session already has jit=off (or on PGlite).
			const disableJitLocally = boundedTagPage && !tx && !jitDisabled;
			const data = disableJitLocally
				? await client.transaction(async (local) => {
						await local.execute(sql`set local jit = off`);
						return readMatches(local);
					})
				: await readMatches(client);
			total = data[0].total;
			rows = data.flatMap(({ media, cursorValue }) =>
				media ? [{ media, cursorValue }] : [],
			);
		} else {
			const where = buildMediaSearchWhere(client, {
				mediaSourceId,
				condition: params.condition,
			});
			if (countKeywordMatches) {
				const matches = await readPage(where);
				rows = matches;
				total = matches[0]?.matchCount ?? 0;
			} else if (cursor) {
				rows = await readPage(
					and(
						bitmap && where ? bitmap.contains(where) : where,
						searchCursorCondition(column, params, cursor),
					),
				);
				total = cursor.total;
			} else {
				[rows, total] = await Promise.all([
					readPage(where),
					count
						.from(medias)
						.where(where)
						.then(([row]) => row.total),
				]);
			}
		}
		const result = cursorMode ? rows.slice(0, limit) : rows;
		const last = result.at(-1);
		return {
			media: result.map((row) => mapToMedia(row.media)),
			total,
			...(cursorMode && {
				nextCursor:
					last && rows.length > limit
						? { id: last.media.id, value: last.cursorValue, total }
						: null,
			}),
		};
	};
}

// ============================================================================
// Factory Function
// ============================================================================

function prepareMediaDetails(client: DrizzleExecutor) {
	return client.query.medias
		.findFirst({
			where: { id: { eq: sql.placeholder("mediaId") } },
			with: {
				tags: {
					with: {
						tag: true,
					},
				},
				details: true,
				generationInfo: true,
				authors: {
					with: {
						accounts: true,
					},
				},
				urls: true,
				characters: {
					with: {
						character: {
							with: {
								ipLinks: {
									with: {
										ip: true,
									},
								},
							},
						},
					},
				},
				ips: {
					with: {
						ip: true,
					},
				},
			},
		})
		.prepare();
}

export function createMediaRepository(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
	deps?: {
		/** All connections must have JIT disabled. SHOW on a pooled executor only samples one. */
		jitDisabled?: boolean;
		logger?: {
			info?(data: unknown, msg?: string): void;
			error?(data: unknown, msg?: string): void;
		};
		authorRepository?: import("@solid-imager/core/authors").IAuthorRepository;
		tagRepository?: TagRepositoryType;
	},
): IMediaRepository {
	const executeSearch = makeExecuteSearch(
		getExecutor,
		deps?.jitDisabled === true,
	);
	// A prepared query belongs to its executor, including when it runs in a transaction.
	const mediaDetailsQueries = new WeakMap<
		DrizzleExecutor,
		ReturnType<typeof prepareMediaDetails>
	>();

	return {
		getStatistics: (input) => readLibraryStatistics(getExecutor(), input),
		aggregateMedia(input, tx) {
			const client = getExecutor(tx);
			const where = buildMediaSearchWhere(client, {
				mediaSourceId: input.sourceId,
				condition: input.condition,
			});
			return readMediaAggregate(client, input, where);
		},
		getBatchDetails: (input, tx) =>
			readBatchMediaDetails(getExecutor(tx), input),
		findRelatedAnchor: (mediaId) => readRelatedAnchor(getExecutor(), mediaId),
		async findRelatedByRelation(mediaId, relation, limit, seed) {
			const rows = await readRelatedMedia(
				getExecutor(),
				mediaId,
				relation,
				limit,
				seed,
			);
			return rows.map(mapToMedia);
		},
		async findRelatedByTags(mediaId, limit, seed) {
			const executor = getExecutor();
			const matches = !deps?.jitDisabled
				? await executor.transaction(async (tx) => {
						// JIT compilation dominates this short, bounded query on PostgreSQL.
						await tx.execute(sql`set local jit = off`);
						return readRelatedTagMatches(tx, mediaId, limit, seed);
					})
				: await readRelatedTagMatches(executor, mediaId, limit, seed);
			if (matches.length === 0) return [];
			const rows = await executor
				.select()
				.from(medias)
				.where(
					inArray(
						medias.id,
						matches.map((match) => match.mediaId),
					),
				);
			const byId = new Map(rows.map((row) => [row.id, mapToMedia(row)]));
			return matches.flatMap((match) => {
				const media = byId.get(match.mediaId);
				return media ? [{ media, score: match.score }] : [];
			});
		},
		getRelatedMediaSignals: (mediaIds) =>
			readRelatedMediaSignals(getExecutor(), mediaIds),
		async updateActivity(sourceId, mediaId, change) {
			return getExecutor().transaction(async (tx) => {
				const [media] = await tx
					.select({ id: medias.id })
					.from(medias)
					.where(
						and(eq(medias.id, mediaId), eq(medias.mediaSourceId, sourceId)),
					)
					.for("share");
				if (!media) throw new ResourceNotFoundError("Media", mediaId);

				if (!("viewId" in change)) {
					const [updated] = await tx
						.insert(mediaDetails)
						.values({ mediaId, ...change })
						.onConflictDoUpdate({ target: mediaDetails.mediaId, set: change })
						.returning();
					return mapActivity(updated);
				}

				const viewedAt = new Date();
				const [visit] = await tx
					.insert(viewHistory)
					.values({ id: change.viewId, mediaId, viewedAt })
					.onConflictDoNothing({ target: viewHistory.id })
					.returning();
				if (!visit) {
					const [existing] = await tx
						.select({ mediaId: viewHistory.mediaId })
						.from(viewHistory)
						.where(eq(viewHistory.id, change.viewId));
					if (existing?.mediaId !== mediaId)
						throw new ResourceConflictError(
							"View ID belongs to another media item",
						);
					const [details] = await tx
						.select()
						.from(mediaDetails)
						.where(eq(mediaDetails.mediaId, mediaId));
					return mapActivity(details ?? null);
				}
				const [updated] = await tx
					.insert(mediaDetails)
					.values({ mediaId, viewCount: 1, lastViewedAt: viewedAt })
					.onConflictDoUpdate({
						target: mediaDetails.mediaId,
						set: {
							viewCount: sql`coalesce(${mediaDetails.viewCount}, 0) + 1`,
							lastViewedAt: sql`greatest(${mediaDetails.lastViewedAt}, excluded.last_viewed_at)`,
						},
					})
					.returning();
				return mapActivity(updated);
			});
		},

		/**
		 * Retrieves a specific media item by its ID.
		 */
		async clearAiAssociations(mediaId, tx) {
			const ids = Array.isArray(mediaId) ? mediaId : [mediaId];
			if (!ids.length) return;
			const client = getExecutor(tx);
			await lockTagNames(client, true);
			// Serialize replacement even when this media has no AI associations yet.
			await client
				.select({ id: medias.id })
				.from(medias)
				.where(inArray(medias.id, ids))
				.orderBy(medias.id)
				.for("update");
			for (const table of [mediaTags, mediaCharacters, mediaIps]) {
				await client
					.delete(table)
					.where(and(inArray(table.mediaId, ids), eq(table.source, "AI")));
			}
		},

		async findById(mediaId: string, tx?: Transaction): Promise<Media | null> {
			try {
				const client = getExecutor(tx);
				const result = await client
					.select()
					.from(medias)
					.where(eq(medias.id, mediaId));
				if (result.length === 0) {
					return null;
				}
				return mapToMedia(result[0]);
			} catch (e) {
				if (e instanceof ResourceNotFoundError) {
					return null;
				}
				throw new UnexpectedError(
					`Failed to select media by ID: ${mediaId}`,
					e,
				);
			}
		},

		async findByIds(mediaIds: string[], tx?: Transaction): Promise<Media[]> {
			if (mediaIds.length === 0) return [];
			try {
				const client = getExecutor(tx);
				const CHUNK_SIZE = 500;
				const results: InferSelectModel<typeof medias>[] = [];
				for (let i = 0; i < mediaIds.length; i += CHUNK_SIZE) {
					const chunk = mediaIds.slice(i, i + CHUNK_SIZE);
					const chunkResults = await client
						.select()
						.from(medias)
						.where(inArray(medias.id, chunk));
					results.push(...chunkResults);
				}
				return results.map(mapToMedia);
			} catch (e) {
				throw new UnexpectedError(`Failed to select media by IDs`, e);
			}
		},

		/**
		 * Retrieves a specific media item by Source ID and File Path.
		 */
		async findByPath(
			sourceId: string,
			filePath: string,
			tx?: Transaction,
		): Promise<Media | null> {
			try {
				const client = getExecutor(tx);
				const result = await client
					.select()
					.from(medias)
					.where(
						and(
							eq(medias.mediaSourceId, sourceId),
							eq(medias.filePath, filePath),
						),
					);
				if (result.length === 0) {
					return null;
				}
				return mapToMedia(result[0]);
			} catch (error) {
				throw new UnexpectedError(
					"Failed to select media by source ID and file path",
					error,
				);
			}
		},

		/**
		 * Creates a new media entry in the database.
		 */
		async create(media: AddMediaRequest, tx?: Transaction): Promise<Media> {
			try {
				const client = getExecutor(tx);
				const newMedia: NewMedia = {
					...media,
					status: "active",
					indexedAt: new Date(),
				};
				const result = await client.insert(medias).values(newMedia).returning();
				return mapToMedia(result[0]);
			} catch (error) {
				throw new UnexpectedError("Failed to insert media", error);
			}
		},

		/**
		 * Upserts a media entry in the database.
		 */
		async upsert(media: AddMediaRequest, tx?: Transaction): Promise<Media> {
			try {
				const client = getExecutor(tx);
				const newMedia: NewMedia = {
					...media,
					status: "active",
					indexedAt: new Date(),
				};
				const result = await client
					.insert(medias)
					.values(newMedia)
					.onConflictDoUpdate({
						target: [medias.mediaSourceId, medias.filePath],
						set: {
							fileName: newMedia.fileName,
							mediaType: newMedia.mediaType,
							width: newMedia.width,
							height: newMedia.height,
							fileSize: newMedia.fileSize,
							description: newMedia.description,
							createdAt: newMedia.createdAt,
							modifiedAt: newMedia.modifiedAt,
							status: newMedia.status,
						},
					})
					.returning();
				return mapToMedia(result[0]);
			} catch (error) {
				throw new UnexpectedError("Failed to upsert media", error);
			}
		},

		/**
		 * Updates an existing media entry.
		 */
		async update(
			mediaId: string,
			updates: UpdateMediaRequest,
			tx?: Transaction,
		): Promise<Media> {
			try {
				const client = getExecutor(tx);
				const dbUpdates: Partial<NewMedia> = {};

				if (updates.filePath !== undefined) {
					dbUpdates.filePath = updates.filePath;
				}
				if (updates.fileName !== undefined) {
					dbUpdates.fileName = updates.fileName;
				}
				if (updates.fileSize !== undefined) {
					dbUpdates.fileSize = updates.fileSize;
				}
				if (updates.mediaType !== undefined) {
					dbUpdates.mediaType = updates.mediaType;
				}
				if (updates.width !== undefined) {
					dbUpdates.width = updates.width;
				}
				if (updates.height !== undefined) {
					dbUpdates.height = updates.height;
				}
				if (updates.description !== undefined) {
					dbUpdates.description = updates.description;
				}
				if (updates.createdAt !== undefined) {
					dbUpdates.createdAt = updates.createdAt;
				}

				const result = await client
					.update(medias)
					.set({
						...dbUpdates,
						// Metadata edits preserve the original's file modification time.
						modifiedAt: updates.modifiedAt ?? sql`${medias.modifiedAt}`,
					})
					.where(eq(medias.id, mediaId))
					.returning();

				if (result.length === 0) {
					throw new ResourceNotFoundError("Media", mediaId);
				}
				return mapToMedia(result[0]);
			} catch (error) {
				if (error instanceof ResourceNotFoundError) {
					throw error;
				}
				throw new UnexpectedError(
					`Failed to update media with ID: ${mediaId}`,
					error,
				);
			}
		},

		/**
		 * Deletes a media entry from the database.
		 */
		async delete(mediaId: string, tx?: Transaction): Promise<void> {
			try {
				const client = getExecutor(tx);
				const result = await client
					.delete(medias)
					.where(eq(medias.id, mediaId))
					.returning();
				if (result.length === 0) {
					throw new ResourceNotFoundError("Media", mediaId);
				}
			} catch (error) {
				if (error instanceof ResourceNotFoundError) {
					throw error;
				}
				throw new UnexpectedError(
					`Failed to delete media with ID: ${mediaId}`,
					error,
				);
			}
		},

		/**
		 * Searches for media based on criteria using recursive query builder.
		 */
		search(
			mediaSourceId: string,
			params: MediaSearchRequest,
			tx?: Transaction,
		): Promise<MediaSearchResponse> {
			return executeSearch(params, mediaSourceId, tx);
		},

		globalSearch(
			params: MediaSearchRequest,
			tx?: Transaction,
		): Promise<MediaSearchResponse> {
			return executeSearch(params, undefined, tx);
		},

		async getDetails(
			mediaId: string,
			tx?: Transaction,
		): Promise<MediaDetails | null> {
			try {
				const client = getExecutor(tx);
				let query = mediaDetailsQueries.get(client);
				if (!query) {
					query = prepareMediaDetails(client);
					mediaDetailsQueries.set(client, query);
				}
				const result = await query.execute({ mediaId });

				if (!result) {
					return null;
				}

				return mapToMediaDetails(result);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to get media details for mediaId: ${mediaId}`,
					error,
				);
			}
		},

		async getTags(mediaId: string, tx?: Transaction): Promise<MediaTag[]> {
			const tagRepo = deps?.tagRepository;
			if (tagRepo) {
				return await tagRepo.findByMediaId(mediaId, tx);
			}
			// Fallback: query directly
			const client = getExecutor(tx);
			const rows = await client
				.select()
				.from(mediaTags)
				.innerJoin(tags, eq(mediaTags.tagId, tags.id))
				.where(eq(mediaTags.mediaId, mediaId));
			return rows.map((r): MediaTag => ({
				id: r.tags.id,
				name: r.tags.name,
				description: r.tags.description,
				attribute: r.tags.attribute,
				color: r.tags.color,
				source: r.media_tags.source,
				authorId: r.tags.authorId,
				createdAt: r.tags.createdAt,
				updatedAt: r.tags.updatedAt,
				type: isTagType(r.media_tags.tagType)
					? r.media_tags.tagType
					: "positive",
				confidence: r.media_tags.confidence,
			}));
		},

		async getGenerationInfo(
			mediaId: string,
			tx?: Transaction,
		): Promise<MediaGenerationInfo | null> {
			try {
				const client = getExecutor(tx);
				const result = await client
					.select()
					.from(mediaGenerationInfo)
					.where(eq(mediaGenerationInfo.mediaId, mediaId));
				if (result.length === 0) {
					return null;
				}
				const info = result[0];
				return {
					...info,
					aiGenerated: info.aiGenerated ?? false,
					modelName: info.modelName ?? "",
					seed: info.seed ?? -1,
					cfgScale: info.cfgScale ?? 0,
					steps: info.steps ?? 0,
				};
			} catch (error) {
				throw new UnexpectedError(
					`Failed to select media generation info for mediaId: ${mediaId}`,
					error,
				);
			}
		},

		async getAuthors(mediaId: string, tx?: Transaction): Promise<Author[]> {
			const authorRepo = deps?.authorRepository;
			if (authorRepo) {
				return await authorRepo.findByMediaId(mediaId, tx);
			}
			return createAuthorRepository(getExecutor).findByMediaId(mediaId, tx);
		},

		async getUrls(mediaId: string, tx?: Transaction): Promise<MediaUrl[]> {
			try {
				const client = getExecutor(tx);
				const results = await client
					.select()
					.from(mediaUrls)
					.where(eq(mediaUrls.mediaId, mediaId));
				return results.map(mapToMediaUrl);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to select media URLs for mediaId: ${mediaId}`,
					error,
				);
			}
		},

		async addUrls(
			mediaId: string,
			urls: string[],
			tx?: Transaction,
		): Promise<MediaUrl[]> {
			if (urls.length === 0) {
				return [];
			}
			try {
				const client = getExecutor(tx);
				const values = urls.map((url) => ({
					mediaId,
					url,
				}));
				const results = await client
					.insert(mediaUrls)
					.values(values)
					.onConflictDoNothing({
						target: [mediaUrls.mediaId, mediaUrls.url],
					})
					.returning();
				return results.map(mapToMediaUrl);
			} catch (error) {
				throw new UnexpectedError("Failed to insert media URLs", error);
			}
		},

		async upsertGenerationInfo(
			mediaId: string,
			prompt: string | null,
			workflow: unknown,
			tx?: Transaction,
		): Promise<MediaGenerationInfo> {
			try {
				const client = getExecutor(tx);
				const values = {
					mediaId,
					prompt,
					workflow,
					metadata: { prompt },
				};
				const result = await client
					.insert(mediaGenerationInfo)
					.values(values)
					.onConflictDoUpdate({
						target: mediaGenerationInfo.mediaId,
						set: values,
					})
					.returning();
				const info = result[0];
				return {
					...info,
					aiGenerated: info.aiGenerated ?? false,
					modelName: info.modelName ?? "",
					seed: info.seed ?? -1,
					cfgScale: info.cfgScale ?? 0,
					steps: info.steps ?? 0,
				};
			} catch (error) {
				throw new UnexpectedError(
					`Failed to upsert media generation info for mediaId: ${mediaId}`,
					error,
				);
			}
		},

		// Bulk
		async findAllBySourceId(
			mediaSourceId: string,
			limit = 100,
			offset = 0,
			tx?: Transaction,
		): Promise<Media[]> {
			try {
				const client = getExecutor(tx);
				const query = client
					.select()
					.from(medias)
					.where(eq(medias.mediaSourceId, mediaSourceId))
					.limit(limit)
					.offset(offset);
				const results = await query;
				return results.map(mapToMedia);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to select medias by source ID: ${mediaSourceId}`,
					error,
				);
			}
		},

		async searchInDirectory(
			mediaSourceId: string,
			directoryPath: string,
			params: { query?: string; tags?: string[] },
			tx?: Transaction,
		): Promise<Media[]> {
			try {
				const client = getExecutor(tx);
				const conditions: (SQL | undefined)[] = [
					eq(medias.mediaSourceId, mediaSourceId),
					ilike(medias.filePath, `${escapeLikePattern(directoryPath)}%`),
				];
				if (params.query) {
					const pattern = `%${escapeLikePattern(params.query)}%`;
					conditions.push(
						or(
							ilike(medias.fileName, pattern),
							ilike(medias.description, pattern),
						),
					);
				}
				if (params.tags?.length) {
					const matching = client
						.select({ mediaId: mediaTags.mediaId })
						.from(mediaTags)
						.innerJoin(tags, eq(mediaTags.tagId, tags.id))
						.where(
							or(
								inArray(tags.name, params.tags),
								inArray(
									tags.id,
									client
										.select({ id: tagNameRedirects.tagId })
										.from(tagNameRedirects)
										.where(inArray(tagNameRedirects.name, params.tags)),
								),
							),
						);
					conditions.push(inArray(medias.id, matching));
				}
				const rows = await client
					.select()
					.from(medias)
					.where(and(...conditions));
				return rows.map(mapToMedia);
			} catch (error) {
				throw new UnexpectedError(
					`Failed to search media in directory ${directoryPath} for source ID: ${mediaSourceId}`,
					error,
				);
			}
		},

		async findExistingUrls(
			urls: string[],
			tx?: Transaction,
		): Promise<string[]> {
			if (urls.length === 0) {
				return [];
			}
			const client = getExecutor(tx);
			try {
				const results = await client
					.select({ url: mediaUrls.url })
					.from(mediaUrls)
					.where(inArray(mediaUrls.url, urls));
				return results.map((r) => r.url);
			} catch (error) {
				throw new UnexpectedError("Failed to check existing URLs", error);
			}
		},

		async findIdsWithMissingGenerationInfo(
			tx?: Transaction,
		): Promise<{ id: string; mediaSourceId: string; filePath: string }[]> {
			const client = getExecutor(tx);
			return await client
				.select({
					id: medias.id,
					mediaSourceId: medias.mediaSourceId,
					filePath: medias.filePath,
				})
				.from(medias)
				.leftJoin(
					mediaGenerationInfo,
					eq(medias.id, mediaGenerationInfo.mediaId),
				)
				.where(
					and(eq(medias.status, "active"), isNull(mediaGenerationInfo.mediaId)),
				);
		},

		async findAllMediaIndices(
			options: { limit: number; offset?: number; afterId?: string },
			tx?: Transaction,
		): Promise<{ id: string; mediaSourceId: string; filePath: string }[]> {
			const client = getExecutor(tx);
			const conditions = [eq(medias.status, "active")];
			if (options.afterId) {
				conditions.push(gt(medias.id, options.afterId));
			}
			let query = client
				.select({
					id: medias.id,
					mediaSourceId: medias.mediaSourceId,
					filePath: medias.filePath,
				})
				.from(medias)
				.where(and(...conditions))
				.orderBy(asc(medias.id))
				.$dynamic();

			query = query.limit(options.limit);
			if (options.offset != null) {
				query = query.offset(options.offset);
			}

			return await query;
		},

		async findDuplicates(
			request: FindDuplicatesRequest,
			tx?: Transaction,
		): Promise<FindDuplicatesResponse> {
			const client = getExecutor(tx);

			const mediaConditions = [
				eq(medias.mediaType, "image"),
				eq(medias.status, "active"),
			];
			if (request.mediaSourceId) {
				mediaConditions.push(eq(medias.mediaSourceId, request.mediaSourceId));
			}

			const mediaRows = await client
				.select({
					id: medias.id,
					mediaSourceId: medias.mediaSourceId,
					fileName: medias.fileName,
					filePath: medias.filePath,
					fileSize: medias.fileSize,
					width: medias.width,
					height: medias.height,
					mediaType: medias.mediaType,
					createdAt: medias.createdAt,
					modifiedAt: medias.modifiedAt,
				})
				.from(medias)
				.where(and(...mediaConditions));

			if (mediaRows.length === 0) {
				return { groups: [] };
			}

			const mediaIds = mediaRows.map((row) => row.id);

			// Fetch URLs in chunks to avoid SQLite "too many SQL variables" limit (~999)
			const CHUNK_SIZE = 500;
			const urlRows: { mediaId: string; url: string }[] = [];
			for (let i = 0; i < mediaIds.length; i += CHUNK_SIZE) {
				const chunk = mediaIds.slice(i, i + CHUNK_SIZE);
				const rows = await client
					.select({
						mediaId: mediaUrls.mediaId,
						url: mediaUrls.url,
					})
					.from(mediaUrls)
					.where(inArray(mediaUrls.mediaId, chunk));
				urlRows.push(...rows);
			}

			const urlsByMediaId = new Map<string, string[]>();
			for (const row of urlRows) {
				const arr = urlsByMediaId.get(row.mediaId) || [];
				arr.push(row.url);
				urlsByMediaId.set(row.mediaId, arr);
			}

			const mediaMap = new Map<string, (typeof mediaRows)[number]>();
			for (const row of mediaRows) {
				mediaMap.set(row.id, row);
			}

			// Group media by source ID
			const mediaBySource = new Map<string, (typeof mediaRows)[number][]>();
			for (const row of mediaRows) {
				const arr = mediaBySource.get(row.mediaSourceId) || [];
				arr.push(row);
				mediaBySource.set(row.mediaSourceId, arr);
			}

			const groups: DuplicateGroup[] = [];
			let urlGroupIndex = 0;

			// Process each source independently
			for (const [, sourceMediaRows] of mediaBySource) {
				// Group by source URL complete match (all URLs must match)
				const byUrlSet = new Map<string, string[]>();
				for (const row of sourceMediaRows) {
					const urls = (urlsByMediaId.get(row.id) || []).slice().sort();
					if (urls.length < 2) continue;
					const key = urls.join("\0");
					const arr = byUrlSet.get(key) || [];
					arr.push(row.id);
					byUrlSet.set(key, arr);
				}

				for (const [, ids] of byUrlSet) {
					if (ids.length < 2) continue;
					const group = ids.map((id) => {
						// oxlint-disable-next-line typescript/no-non-null-assertion -- ID mapped from mediaRows
						const row = mediaMap.get(id)!;
						return {
							id: row.id,
							mediaSourceId: row.mediaSourceId,
							fileName: row.fileName,
							filePath: row.filePath,
							fileSize: row.fileSize,
							width: row.width,
							height: row.height,
							mediaType: row.mediaType,
							createdAt: row.createdAt,
							modifiedAt: row.modifiedAt,
							sourceUrls: urlsByMediaId.get(id) || [],
						};
					});
					groups.push({
						id: `url-${urlGroupIndex++}`,
						reason: "sourceUrl",
						media: group,
					});
				}
			}

			return { groups };
		},

		async findMediaIdWithMatchingUrlSet(
			urls: string[],
			tx?: Transaction,
		): Promise<string | null> {
			if (urls.length < 2) return null;

			const client = getExecutor(tx);

			const candidateRows = await client
				.select({ mediaId: mediaUrls.mediaId })
				.from(mediaUrls)
				.where(inArray(mediaUrls.url, urls))
				.groupBy(mediaUrls.mediaId)
				.having(sql`count(*) = ${urls.length}`);

			if (candidateRows.length === 0) return null;

			const candidateIds = candidateRows.map((r) => r.mediaId);

			// Batch-fetch all URLs for all candidates
			const allCandidateUrls = await client
				.select({ mediaId: mediaUrls.mediaId, url: mediaUrls.url })
				.from(mediaUrls)
				.where(inArray(mediaUrls.mediaId, candidateIds));

			// Group by mediaId and check for complete match
			const urlsByCandidate = new Map<string, string[]>();
			for (const row of allCandidateUrls) {
				const arr = urlsByCandidate.get(row.mediaId) || [];
				arr.push(row.url);
				urlsByCandidate.set(row.mediaId, arr);
			}

			const urlSet = new Set(urls);
			for (const [mediaId, existingUrls] of urlsByCandidate) {
				if (existingUrls.length !== urls.length) continue;
				if (existingUrls.every((u) => urlSet.has(u))) {
					return mediaId;
				}
			}

			return null;
		},

		async findAllPathsBySourceId(
			mediaSourceId: string,
			tx?: Transaction,
		): Promise<{ id: string; filePath: string }[]> {
			try {
				const client = getExecutor(tx);
				return await client
					.select({
						id: medias.id,
						filePath: medias.filePath,
					})
					.from(medias)
					.where(eq(medias.mediaSourceId, mediaSourceId));
			} catch (error) {
				if (deps?.logger?.error) {
					deps.logger.error(
						{ error, mediaSourceId },
						"Database error in findAllPathsBySourceId",
					);
				}
				throw new UnexpectedError(
					`Failed to select media paths by source ID: ${mediaSourceId}`,
					error,
				);
			}
		},

		async bulkUpdate(
			mediaIds: string[],
			updates: UpdateMediaRequest,
			tx?: Transaction,
		): Promise<void> {
			if (mediaIds.length === 0) return;
			try {
				const client = getExecutor(tx);
				const dbUpdates: Partial<NewMedia> = {};

				if (updates.filePath !== undefined) {
					dbUpdates.filePath = updates.filePath;
				}
				if (updates.fileName !== undefined) {
					dbUpdates.fileName = updates.fileName;
				}
				if (updates.fileSize !== undefined) {
					dbUpdates.fileSize = updates.fileSize;
				}
				if (updates.mediaType !== undefined) {
					dbUpdates.mediaType = updates.mediaType;
				}
				if (updates.width !== undefined) {
					dbUpdates.width = updates.width;
				}
				if (updates.height !== undefined) {
					dbUpdates.height = updates.height;
				}
				if (updates.description !== undefined) {
					dbUpdates.description = updates.description;
				}
				if (updates.createdAt !== undefined) {
					dbUpdates.createdAt = updates.createdAt;
				}

				dbUpdates.modifiedAt = updates.modifiedAt || new Date();

				const CHUNK_SIZE = 500;
				for (let i = 0; i < mediaIds.length; i += CHUNK_SIZE) {
					const chunk = mediaIds.slice(i, i + CHUNK_SIZE);
					await client
						.update(medias)
						.set(dbUpdates)
						.where(inArray(medias.id, chunk));
				}
			} catch (error) {
				throw new UnexpectedError("Failed to bulk update media", error);
			}
		},

		async bulkDelete(mediaSourceId, mediaIds, tx) {
			if (mediaIds.length === 0) return [];
			try {
				const client = getExecutor(tx);
				const CHUNK_SIZE = 500;
				const deleted: Pick<
					InferSelectModel<typeof medias>,
					"id" | "filePath"
				>[] = [];
				for (let i = 0; i < mediaIds.length; i += CHUNK_SIZE) {
					const chunk = mediaIds.slice(i, i + CHUNK_SIZE);
					const rows = await client
						.delete(medias)
						.where(
							and(
								eq(medias.mediaSourceId, mediaSourceId),
								inArray(medias.id, chunk),
							),
						)
						.returning();
					deleted.push(...rows.map(({ id, filePath }) => ({ id, filePath })));
				}
				return deleted;
			} catch (error) {
				throw new UnexpectedError("Failed to bulk delete media", error);
			}
		},

		async bulkUpdatePaths(
			updates: { id: string; filePath: string; fileName: string }[],
			tx?: Transaction,
		): Promise<void> {
			if (updates.length === 0) return;
			try {
				const runUpdates = async (executor: DrizzleExecutor) => {
					const CHUNK_SIZE = 500;
					for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
						const chunk = updates.slice(i, i + CHUNK_SIZE);
						const idList = chunk.map((u) => u.id);
						const filePathChunks: SQL[] = [sql`case ${medias.id}`];
						const fileNameChunks: SQL[] = [sql`case ${medias.id}`];

						for (const u of chunk) {
							filePathChunks.push(sql`when ${u.id} then ${u.filePath}`);
							fileNameChunks.push(sql`when ${u.id} then ${u.fileName}`);
						}

						filePathChunks.push(sql`else ${medias.filePath} end`);
						fileNameChunks.push(sql`else ${medias.fileName} end`);

						const filePathSql = sql.join(filePathChunks, sql.raw(" "));
						const fileNameSql = sql.join(fileNameChunks, sql.raw(" "));

						await executor
							.update(medias)
							.set({
								filePath: filePathSql,
								fileName: fileNameSql,
								modifiedAt: new Date(),
							})
							.where(inArray(medias.id, idList));
					}
				};

				if (tx) {
					await runUpdates(getExecutor(tx));
				} else {
					await getExecutor().transaction(async (innerTx) => {
						await runUpdates(innerTx);
					});
				}
			} catch (error) {
				throw new UnexpectedError("Failed to bulk update media paths", error);
			}
		},

		updatePositiveTags: (input) =>
			getExecutor().transaction((tx) => writePositiveMediaTags(tx, input)),

		async bulkAddTags(
			mediaIds: string[],
			tagIds: string[],
			tx?: Transaction,
		): Promise<void> {
			if (mediaIds.length === 0 || tagIds.length === 0) return;
			try {
				const execute = async (client: DrizzleExecutor) => {
					await assertTagIdsExist(client, tagIds);
					const values = mediaIds.flatMap((mediaId) =>
						tagIds.map((tagId) => ({
							mediaId,
							tagId,
							tagType: "positive" as const,
							confidence: 1.0,
						})),
					);

					const CHUNK_SIZE = 500;
					for (let i = 0; i < values.length; i += CHUNK_SIZE) {
						const chunk = values.slice(i, i + CHUNK_SIZE);
						await client
							.insert(mediaTags)
							.values(chunk)
							.onConflictDoNothing({
								target: [mediaTags.mediaId, mediaTags.tagId, mediaTags.tagType],
							});
					}
				};
				if (tx) await execute(getExecutor(tx));
				else await getExecutor().transaction(execute);
			} catch (error) {
				if (error instanceof ResourceConflictError) throw error;
				throw new UnexpectedError("Failed to bulk add tags to media", error);
			}
		},

		async bulkRemoveTags(
			mediaIds: string[],
			tagIds: string[],
			tx?: Transaction,
		): Promise<void> {
			if (mediaIds.length === 0 || tagIds.length === 0) return;
			try {
				const execute = async (client: DrizzleExecutor) => {
					await assertTagIdsExist(client, tagIds);
					await client
						.delete(mediaTags)
						.where(
							and(
								inArray(mediaTags.mediaId, mediaIds),
								inArray(mediaTags.tagId, tagIds),
							),
						);
				};
				if (tx) await execute(getExecutor(tx));
				else await getExecutor().transaction(execute);
			} catch (error) {
				if (error instanceof ResourceConflictError) throw error;
				throw new UnexpectedError(
					"Failed to bulk remove tags from media",
					error,
				);
			}
		},
	};
}
