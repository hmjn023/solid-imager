import * as ark from "../../validation";
import { externalSearchSchema } from "../external-viewer/search";

/** Only Danbooru's HTTPS media hosts may be used by the remote viewer. */
export const danbooruMediaUrlSchema = ark.url().refine((value) => {
	const url = URL.parse(value);
	return (
		url !== null &&
		url.protocol === "https:" &&
		!url.username &&
		!url.password &&
		!url.port &&
		(url.hostname === "donmai.us" || url.hostname.endsWith(".donmai.us"))
	);
});

/** Only CDN derivatives may be served through the thumbnail relay. */
export const danbooruThumbnailUrlSchema = danbooruMediaUrlSchema.refine(
	(value) => {
		const url = URL.parse(value);
		return (
			url?.hostname === "cdn.donmai.us" &&
			/^\/(?:[0-9]+x[0-9]+|preview)\/[a-f0-9/]+\.(?:jpg|png|webp)$/i.test(
				url.pathname,
			)
		);
	},
);

export const danbooruPostSchema = ark.object({
	id: ark.number().int().positive(),
	previewUrl: danbooruMediaUrlSchema.nullable(),
	sampleUrl: danbooruMediaUrlSchema.nullable(),
	fileUrl: danbooruMediaUrlSchema.nullable(),
	fileExt: ark.string(),
	width: ark.number().int().nonnegative(),
	height: ark.number().int().nonnegative(),
	fileSize: ark.number().int().nonnegative(),
	rating: ark.string(),
	score: ark.number().int(),
	createdAt: ark.iso.datetime({ offset: true }),
	source: ark.string(),
	tags: ark.object({
		general: ark.array(ark.string()),
		artist: ark.array(ark.string()),
		copyright: ark.array(ark.string()),
		character: ark.array(ark.string()),
		meta: ark.array(ark.string()),
	}),
});
export type DanbooruPost = ark.Output<typeof danbooruPostSchema>;

export const danbooruSearchSchema = externalSearchSchema.extend({
	limit: ark.number().int().min(1).max(100).default(40),
});
export type DanbooruSearch = ark.Output<typeof danbooruSearchSchema>;
export const danbooruSearchResultSchema = ark.object({
	posts: ark.array(danbooruPostSchema),
	hasNextPage: ark.boolean(),
});
export type DanbooruSearchResult = ark.Output<
	typeof danbooruSearchResultSchema
>;

export const danbooruTagSchema = ark.object({
	name: ark.string(),
	category: ark.number().int(),
	postCount: ark.number().int().nonnegative(),
});
export type DanbooruTag = ark.Output<typeof danbooruTagSchema>;
export const danbooruTagSearchSchema = ark.object({
	query: ark.string().trim().min(1).max(100),
});
export const danbooruPostRequestSchema = ark.object({
	id: ark.number().int().positive(),
});
