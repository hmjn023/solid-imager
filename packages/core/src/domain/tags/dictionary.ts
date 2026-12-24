import "../../ark.config";
import { type } from "arktype";
import { jobStatusSchema } from "../jobs/schemas";
import { isoDatetimeSchema, uuidSchema } from "../shared/primitives";

export {
	TAG_DICTIONARY_JOB,
	tagDictionaryJobPayloadSchema,
} from "./dictionary-job";
export const TAG_DICTIONARY_PAGE_SIZE = 30;
export const tagDictionaryCategorySchema = type("0 | 1 | 3 | 4 | 5");
export const tagDictionarySourceSchema = type("'tags' | 'wiki' | 'attributes'");
export type TagDictionarySource = typeof tagDictionarySourceSchema.infer;

export const tagDictionaryEntrySchema = type({
	name: "string",
	category: tagDictionaryCategorySchema,
	postCount: "0 <= number.integer <= 9007199254740991",
	japanese: "string | null",
	aliases: "string[]",
	wikiNames: "string[]",
	attributes: "string[]",
});
export const tagDictionaryDetailSchema = tagDictionaryEntrySchema.merge({
	body: "string | null",
	wikiUpdatedAt: isoDatetimeSchema.or("null"),
	wikiSource: "'snapshot' | 'danbooru' | null",
});
export const tagDictionarySearchSchema = type({
	query: type("string.trim").to("string <= 200").default(""),
	"category?": tagDictionaryCategorySchema,
	offset: "0 <= number.integer <= 1000000 = 0",
});
export const tagDictionarySearchResultSchema = type({
	items: tagDictionaryEntrySchema.array(),
	hasMore: "boolean",
});
export const tagDictionaryLegacySearchSchema =
	tagDictionarySearchSchema.omit("category");
const tagDictionaryLegacyItemSchema = type({
	id: uuidSchema,
	name: "string",
});
export const tagDictionaryLegacyResultSchema = type({
	items: tagDictionaryLegacyItemSchema.array(),
	hasMore: "boolean",
});
export const tagDictionaryMigrationSchema = type({
	tagId: uuidSchema,
	sourceName: "string >= 1",
	target: type("string.trim").to("1 <= string <= 200"),
});
export const tagDictionarySnapshotSchema = type({
	source: tagDictionarySourceSchema,
	version: "string",
	count: "0 <= number.integer <= 9007199254740991",
	installedAt: isoDatetimeSchema,
});
const tagDictionaryStatusJobSchema = type({
	id: uuidSchema,
	status: jobStatusSchema,
	updatedAt: isoDatetimeSchema,
	error: "string | null",
});
export const tagDictionaryStatusSchema = type({
	snapshots: tagDictionarySnapshotSchema.array(),
	job: tagDictionaryStatusJobSchema.or("null"),
});

export type TagDictionaryEntry = typeof tagDictionaryEntrySchema.infer;
export type TagDictionaryDetail = typeof tagDictionaryDetailSchema.infer;
export type TagDictionarySearch = typeof tagDictionarySearchSchema.inferIn;
export type TagDictionarySearchResult =
	typeof tagDictionarySearchResultSchema.infer;
export type TagDictionaryStatus = typeof tagDictionaryStatusSchema.infer;
export type TagDictionaryLegacySearch =
	typeof tagDictionaryLegacySearchSchema.inferIn;
export type TagDictionaryLegacyResult =
	typeof tagDictionaryLegacyResultSchema.infer;
export type TagDictionaryMigration = typeof tagDictionaryMigrationSchema.infer;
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
		input: typeof tagDictionarySearchSchema.infer,
	) => Promise<TagDictionarySearchResult>;
	detail: (name: string) => Promise<TagDictionaryDetail | null>;
	matchNames: (
		names: readonly string[],
	) => Promise<ReadonlyMap<string, string>>;
	listLegacy: (
		input: typeof tagDictionaryLegacySearchSchema.infer,
	) => Promise<TagDictionaryLegacyResult>;
	migrateLegacy: (input: TagDictionaryMigration) => Promise<boolean>;
	reconcileLegacy: (attempt: TagDictionaryAttempt) => Promise<void>;
	replace: (
		data: TagDictionaryImport,
		version: string,
		attempt: TagDictionaryAttempt,
	) => Promise<number>;
};
