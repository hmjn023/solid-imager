import * as ark from "../../validation";
import { pixivUserIdSchema } from "./pixiv-session";

export const pixivFeedSchema = ark.enum([
	"daily",
	"weekly",
	"monthly",
	"rookie",
	"follow",
]);
export type PixivFeed = ark.Output<typeof pixivFeedSchema>;

export const pixivBookmarkVisibilitySchema = ark.enum(["public", "private"]);
export const pixivBookmarkFilterSchema = ark.object({
	visibility: pixivBookmarkVisibilitySchema,
	tag: ark.string().max(200).default(""),
});
export type PixivBookmarkFilter = ark.Output<typeof pixivBookmarkFilterSchema>;

export const externalSearchSchema = ark.object({
	pixivFeed: pixivFeedSchema.optional(),
	tags: ark.string().trim().max(1000).default(""),
	page: ark.number().int().min(1).max(1000).default(1),
});
export const viewerProviderSchema = ark.enum(["danbooru", "pixiv"]);
export type ViewerProvider = ark.Output<typeof viewerProviderSchema>;
export type ExternalSearch = ark.Output<typeof externalSearchSchema>;
export const pixivBookmarksRequestSchema = pixivBookmarkFilterSchema.extend({
	page: externalSearchSchema.shape.page,
});
export type PixivBookmarksRequest = ark.Output<
	typeof pixivBookmarksRequestSchema
>;
export const viewerRequestSchema = externalSearchSchema.extend({
	provider: viewerProviderSchema,
	literalPixivTag: ark.boolean().optional(),
	pixivUserId: pixivUserIdSchema.optional(),
	choices: ark
		.record(ark.string().min(1).max(200), ark.string().min(1).max(200))
		.optional(),
});
export const viewerTagSchema = ark.object({
	name: ark.string(),
	category: ark.number().int().nullable(),
	postCount: ark.number().int().nonnegative().nullable(),
});
export type ViewerTag = ark.Output<typeof viewerTagSchema>;
export const tagMappingSchema = ark.object({
	tag: ark.string(),
	names: ark.array(ark.string()),
	selected: ark.string(),
	source: ark.enum(["wiki", "snapshot", "literal"]),
});
export type TagMapping = ark.Output<typeof tagMappingSchema>;
