import "../../ark.config";
import { type } from "arktype";
import { isSafeRecord } from "../shared/primitives";
import { pixivUserIdSchema } from "./pixiv-session";

export const pixivFeedSchema = type(
	"'daily' | 'weekly' | 'monthly' | 'rookie' | 'follow'",
);
export type PixivFeed = typeof pixivFeedSchema.infer;

export const pixivBookmarkVisibilitySchema = type("'public' | 'private'");
export const pixivBookmarkFilterSchema = type({
	visibility: pixivBookmarkVisibilitySchema,
	tag: "string <= 200 = ''",
});
export type PixivBookmarkFilter = typeof pixivBookmarkFilterSchema.infer;

export const externalSearchPageSchema = type("1 <= number.integer <= 1000");
export const viewerRequestTagsSchema = type("string.trim").to("string <= 1000");
export const viewerRequestChoicesSchema = type({
	"+": "reject",
	"[1 <= string <= 200]": "1 <= string <= 200",
}).narrow(isSafeRecord);

export const externalSearchSchema = type({
	"pixivFeed?": pixivFeedSchema,
	tags: viewerRequestTagsSchema.default(""),
	page: externalSearchPageSchema.default(1),
});
export const viewerProviderSchema = type("'danbooru' | 'pixiv'");
export type ViewerProvider = typeof viewerProviderSchema.infer;
export type ExternalSearch = typeof externalSearchSchema.infer;
export const pixivBookmarksRequestSchema = pixivBookmarkFilterSchema.merge({
	page: externalSearchPageSchema.default(1),
});
export type PixivBookmarksRequest = typeof pixivBookmarksRequestSchema.infer;
export const viewerRequestSchema = externalSearchSchema.merge({
	provider: viewerProviderSchema,
	"literalPixivTag?": "boolean",
	"pixivUserId?": pixivUserIdSchema,
	"choices?": viewerRequestChoicesSchema,
});
export const viewerTagSchema = type({
	name: "string",
	category: "(number.integer & number.safe) | null",
	postCount: "(0 <= number.integer <= 9007199254740991) | null",
});
export type ViewerTag = typeof viewerTagSchema.infer;
export const tagMappingSchema = type({
	tag: "string",
	names: "string[]",
	selected: "string",
	source: "'wiki' | 'snapshot' | 'literal'",
});
export type TagMapping = typeof tagMappingSchema.infer;
