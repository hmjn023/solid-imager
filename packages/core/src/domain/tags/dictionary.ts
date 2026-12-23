import * as ark from "../../validation";
import { jobStatusSchema } from "../jobs/schemas";

export {
	TAG_DICTIONARY_JOB,
	tagDictionaryJobPayloadSchema,
} from "./dictionary-job";
export const TAG_DICTIONARY_PAGE_SIZE = 30;
export const tagDictionaryCategorySchema = ark.union([
	ark.literal(0),
	ark.literal(1),
	ark.literal(3),
	ark.literal(4),
	ark.literal(5),
]);
export const tagDictionarySourceSchema = ark.enum([
	"tags",
	"wiki",
	"attributes",
]);
export type TagDictionarySource = ark.Output<typeof tagDictionarySourceSchema>;

export const tagDictionaryEntrySchema = ark.object({
	name: ark.string(),
	category: tagDictionaryCategorySchema,
	postCount: ark.number().int().nonnegative(),
	japanese: ark.string().nullable(),
	aliases: ark.array(ark.string()),
	wikiNames: ark.array(ark.string()),
	attributes: ark.array(ark.string()),
});
export const tagDictionaryDetailSchema = tagDictionaryEntrySchema.extend({
	body: ark.string().nullable(),
	wikiUpdatedAt: ark.iso.datetime().nullable(),
	wikiSource: ark.enum(["snapshot", "danbooru"]).nullable(),
});
export const tagDictionarySearchSchema = ark.object({
	query: ark.string().trim().max(200).default(""),
	category: tagDictionaryCategorySchema.optional(),
	offset: ark.number().int().min(0).max(1_000_000).default(0),
});
export const tagDictionarySearchResultSchema = ark.object({
	items: ark.array(tagDictionaryEntrySchema),
	hasMore: ark.boolean(),
});
export const tagDictionaryLegacySearchSchema = tagDictionarySearchSchema.omit({
	category: true,
});
export const tagDictionaryLegacyResultSchema = ark.object({
	items: ark.array(ark.object({ id: ark.uuid(), name: ark.string() })),
	hasMore: ark.boolean(),
});
export const tagDictionaryMigrationSchema = ark.object({
	tagId: ark.uuid(),
	sourceName: ark.string().min(1),
	target: ark.string().trim().min(1).max(200),
});
export const tagDictionarySnapshotSchema = ark.object({
	source: tagDictionarySourceSchema,
	version: ark.string(),
	count: ark.number().int().nonnegative(),
	installedAt: ark.iso.datetime(),
});
export const tagDictionaryStatusSchema = ark.object({
	snapshots: ark.array(tagDictionarySnapshotSchema),
	job: ark
		.object({
			id: ark.uuid(),
			status: jobStatusSchema,
			updatedAt: ark.iso.datetime(),
			error: ark.string().nullable(),
		})
		.nullable(),
});

export type TagDictionaryEntry = ark.Output<typeof tagDictionaryEntrySchema>;
export type TagDictionaryDetail = ark.Output<typeof tagDictionaryDetailSchema>;
export type TagDictionarySearch = ark.Input<typeof tagDictionarySearchSchema>;
export type TagDictionarySearchResult = ark.Output<
	typeof tagDictionarySearchResultSchema
>;
export type TagDictionaryStatus = ark.Output<typeof tagDictionaryStatusSchema>;
export type TagDictionaryLegacySearch = ark.Input<
	typeof tagDictionaryLegacySearchSchema
>;
export type TagDictionaryLegacyResult = ark.Output<
	typeof tagDictionaryLegacyResultSchema
>;
export type TagDictionaryMigration = ark.Output<
	typeof tagDictionaryMigrationSchema
>;
type TagDictionaryAttempt = {
	id: string;
	number: number;
	claimToken?: string | null;
};

/** Danbooru uses underscores while some datasets export spaces. */
export function canonicalTagName(name: string): string {
	return name.trim().toLowerCase().replace(/\s+/gu, "_");
}

export function normalizeTagDictionaryQuery(text: string): string {
	return text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[_\s]+/gu, " ")
		.trim();
}

export type TagDictionaryTagRow = Pick<
	TagDictionaryEntry,
	"name" | "category" | "postCount" | "japanese" | "aliases"
> & { searchText: string };
export type TagDictionaryWikiRow = {
	name: string;
	body: string | null;
	otherNames: string[];
	updatedAt: string;
};
export type TagDictionaryAttributesRow = Pick<
	TagDictionaryEntry,
	"name" | "attributes"
>;
export type TagDictionaryImport =
	| { source: "tags"; rows: Iterable<TagDictionaryTagRow[]> }
	| { source: "wiki"; rows: AsyncIterable<TagDictionaryWikiRow[]> }
	| { source: "attributes"; rows: AsyncIterable<TagDictionaryAttributesRow[]> };

export type TagDictionaryRepository = {
	status: () => Promise<TagDictionaryStatus>;
	queueRefresh: (
		options:
			| { trigger: "manual" }
			| { trigger: "automatic"; completedBefore: Date; retryBefore: Date },
	) => Promise<string | null>;
	search: (
		input: ark.Output<typeof tagDictionarySearchSchema>,
	) => Promise<TagDictionarySearchResult>;
	detail: (name: string) => Promise<TagDictionaryDetail | null>;
	matchNames: (
		names: readonly string[],
	) => Promise<ReadonlyMap<string, string>>;
	listLegacy: (
		input: ark.Output<typeof tagDictionaryLegacySearchSchema>,
	) => Promise<TagDictionaryLegacyResult>;
	migrateLegacy: (input: TagDictionaryMigration) => Promise<boolean>;
	reconcileLegacy: (attempt: TagDictionaryAttempt) => Promise<void>;
	replace: (
		data: TagDictionaryImport,
		version: string,
		attempt: TagDictionaryAttempt,
	) => Promise<number>;
};
