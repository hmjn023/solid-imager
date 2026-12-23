import * as ark from "../../validation";
import { pixivBookmarkVisibilitySchema, tagMappingSchema } from "./search";
import type { DownloadItem } from "../media/schemas";
import { ugoiraMetadataSchema } from "../media/ugoira-schemas";

/** Constrain the CDN relay to pixiv artwork images (including thumbnails). */
export const pixivImageUrlSchema = ark.url().refine((value) => {
	const url = URL.parse(value);
	return (
		!!url &&
		url.origin === "https://i.pximg.net" &&
		!url.username &&
		!url.password &&
		/^\/(?:c\/[^/]+\/)?(?:img-master|img-original|custom-thumb|img-zip-ugoira)\/img\/[\w./-]+\.(?:jpe?g|png|gif|webp)$/i.test(
			url.pathname,
		)
	);
});
export const pixivCardSchema = ark.object({
	id: ark.number().int().positive(),
	title: ark.string(),
	author: ark.string(),
	thumbnail: pixivImageUrlSchema.nullable(),
	pageCount: ark.number().int().positive(),
});
export const pixivRelatedRequestSchema = ark.object({
	id: ark.number().int().positive(),
	ids: ark.array(ark.number().int().positive()).min(1).max(18).optional(),
});
export const pixivRelatedPageSchema = ark.object({
	posts: ark.array(pixivCardSchema),
	nextIds: ark.array(ark.number().int().positive()),
});
export type PixivRelatedPage = ark.Output<typeof pixivRelatedPageSchema>;
export type PixivCard = ark.Output<typeof pixivCardSchema>;
export const pixivBookmarkStateSchema = ark.object({
	visibility: pixivBookmarkVisibilitySchema.nullable(),
	canAdd: ark.boolean(),
});
export type PixivBookmarkState = ark.Output<typeof pixivBookmarkStateSchema>;
export const pixivBookmarkChangeSchema = pixivBookmarkStateSchema
	.pick({ visibility: true })
	.extend({
		id: pixivCardSchema.shape.id,
	});
export type PixivBookmarkChange = ark.Output<typeof pixivBookmarkChangeSchema>;
export const pixivArtworkSchema = pixivCardSchema.extend({
	userId: ark.string().regex(/^\d+$/),
	tags: ark.array(ark.string()),
	createdAt: ark.iso.datetime({ offset: true }),
	pages: ark
		.array(
			ark.object({
				preview: pixivImageUrlSchema,
				original: pixivImageUrlSchema.nullable(),
				width: ark.number().int().positive(),
				height: ark.number().int().positive(),
			}),
		)
		.min(1),
	isAnimation: ark.boolean(),
	animation: ark
		.object({ zip: ark.url(), metadata: ugoiraMetadataSchema })
		.optional(),
});
export type PixivArtwork = ark.Output<typeof pixivArtworkSchema>;
export const pixivSearchResultSchema = ark.object({
	provider: ark.literal("pixiv"),
	posts: ark.array(pixivCardSchema),
	hasNextPage: ark.boolean(),
	word: ark.string(),
	mappings: ark.array(tagMappingSchema),
});
export type PixivSearchResult = ark.Output<typeof pixivSearchResultSchema>;
export function pixivDownloadItem(
	post: PixivArtwork,
	page: number,
): DownloadItem | null {
	const image = post.pages[post.animation ? 0 : page];
	const url = post.animation?.zip ?? image?.original;
	if (!url) return null;
	return {
		targetUrl: url,
		previewUrl: image?.preview,
		sourceUrls: [url, "https://www.pixiv.net/artworks/" + post.id],
		description: post.title,
		createdAt: new Date(post.createdAt),
		authors: [
			{
				name: post.author,
				accountId: post.userId,
				remoteId: post.userId,
				platform: "pixiv",
				profileUrl: "https://www.pixiv.net/users/" + post.userId,
			},
		],
		tags: post.tags.map((name) => ({
			name,
			type: "positive",
			source: "pixiv",
		})),
		...(post.animation ? { ugoira: post.animation.metadata } : {}),
	};
}
