import "../../ark.config";
import { type } from "arktype";
import type { DownloadItem } from "../media/schemas";
import { ugoiraMetadataSchema } from "../media/ugoira-schemas";
import { isoDatetimeOffsetSchema, urlSchema } from "../shared/primitives";
import { pixivBookmarkVisibilitySchema, tagMappingSchema } from "./search";

function isPixivImageUrl(value: string): boolean {
	const url = URL.parse(value);
	return (
		url !== null &&
		url.origin === "https://i.pximg.net" &&
		!url.username &&
		!url.password &&
		/^\/(?:c\/[^/]+\/)?(?:img-master|img-original|custom-thumb|img-zip-ugoira)\/img\/[\w./-]+\.(?:jpe?g|png|gif|webp)$/i.test(
			url.pathname,
		)
	);
}

/** Constrain the CDN relay to pixiv artwork images (including thumbnails). */
export const pixivImageUrlSchema = type("string.trim")
	.to(urlSchema)
	.narrow(
		(value, ctx) =>
			isPixivImageUrl(value) || ctx.mustBe("a valid Pixiv image URL"),
	)
	.configure({ jsonSchema: { type: "string", format: "uri" } });

export const pixivCardIdSchema = type(
	"1 <= number.integer <= 9007199254740991",
);
export const pixivRelatedNextIdsSchema = pixivCardIdSchema.array();

export const pixivCardSchema = type({
	id: pixivCardIdSchema,
	title: "string",
	author: "string",
	thumbnail: pixivImageUrlSchema.or("null"),
	pageCount: "1 <= number.integer <= 9007199254740991",
});
export const pixivRelatedRequestSchema = type({
	id: pixivCardIdSchema,
	"ids?": pixivCardIdSchema.array().atLeastLength(1).atMostLength(18),
});
export const pixivRelatedPageSchema = type({
	posts: pixivCardSchema.array(),
	nextIds: pixivRelatedNextIdsSchema,
});
export type PixivRelatedPage = typeof pixivRelatedPageSchema.infer;
export type PixivCard = typeof pixivCardSchema.infer;
export const pixivBookmarkStateSchema = type({
	visibility: pixivBookmarkVisibilitySchema.or("null"),
	canAdd: "boolean",
});
export type PixivBookmarkState = typeof pixivBookmarkStateSchema.infer;
export const pixivBookmarkChangeSchema = pixivBookmarkStateSchema
	.pick("visibility")
	.merge({
		id: pixivCardIdSchema,
	});
export type PixivBookmarkChange = typeof pixivBookmarkChangeSchema.infer;

const pixivArtworkPageSchema = type({
	preview: pixivImageUrlSchema,
	original: pixivImageUrlSchema.or("null"),
	width: "1 <= number.integer <= 9007199254740991",
	height: "1 <= number.integer <= 9007199254740991",
});

export const pixivArtworkSchema = pixivCardSchema.merge({
	userId: /^\d+$/,
	tags: "string[]",
	createdAt: isoDatetimeOffsetSchema,
	pages: pixivArtworkPageSchema.array().atLeastLength(1),
	isAnimation: "boolean",
	"animation?": {
		zip: urlSchema,
		metadata: ugoiraMetadataSchema,
	},
});
export type PixivArtwork = typeof pixivArtworkSchema.infer;
export const pixivSearchResultSchema = type({
	provider: "'pixiv'",
	posts: pixivCardSchema.array(),
	hasNextPage: "boolean",
	word: "string",
	mappings: tagMappingSchema.array(),
});
export type PixivSearchResult = typeof pixivSearchResultSchema.infer;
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
