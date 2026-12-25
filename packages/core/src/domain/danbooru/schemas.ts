import "../../ark.config";
import { type } from "arktype";
import { externalSearchSchema } from "../external-viewer/search";
import { isoDatetimeOffsetSchema, urlSchema } from "../shared/primitives";

/** Only Danbooru's HTTPS media hosts may be used by the remote viewer. */
export const danbooruMediaUrlSchema = urlSchema.narrow((value, ctx) => {
	const url = URL.parse(value);
	return (
		(url !== null &&
			url.protocol === "https:" &&
			!url.username &&
			!url.password &&
			!url.port &&
			(url.hostname === "donmai.us" || url.hostname.endsWith(".donmai.us"))) ||
		ctx.reject({ message: "Must be an HTTPS Danbooru media URL" })
	);
});

/** Only CDN derivatives may be served through the thumbnail relay. */
export const danbooruThumbnailUrlSchema = danbooruMediaUrlSchema.narrow(
	(value, ctx) => {
		const url = URL.parse(value);
		return (
			(url?.hostname === "cdn.donmai.us" &&
				/^\/(?:[0-9]+x[0-9]+|preview)\/[a-f0-9/]+\.(?:jpg|png|webp)$/i.test(
					url.pathname,
				)) ||
			ctx.reject({ message: "Must be a Danbooru CDN thumbnail URL" })
		);
	},
);

export const danbooruPostSchema = type({
	id: "1 <= number.integer <= 9007199254740991",
	previewUrl: danbooruMediaUrlSchema.or("null"),
	sampleUrl: danbooruMediaUrlSchema.or("null"),
	fileUrl: danbooruMediaUrlSchema.or("null"),
	fileExt: "string",
	width: "0 <= number.integer <= 9007199254740991",
	height: "0 <= number.integer <= 9007199254740991",
	fileSize: "0 <= number.integer <= 9007199254740991",
	rating: "string",
	score: "number.integer & number.safe",
	createdAt: isoDatetimeOffsetSchema,
	source: "string",
	tags: {
		general: "string[]",
		artist: "string[]",
		copyright: "string[]",
		character: "string[]",
		meta: "string[]",
	},
});
export type DanbooruPost = typeof danbooruPostSchema.infer;

export const danbooruSearchSchema = externalSearchSchema.merge({
	limit: "1 <= number.integer <= 100 = 40",
});
export type DanbooruSearch = typeof danbooruSearchSchema.infer;
export const danbooruSearchResultSchema = type({
	posts: danbooruPostSchema.array(),
	hasNextPage: "boolean",
});
export type DanbooruSearchResult = typeof danbooruSearchResultSchema.infer;

export const danbooruTagSchema = type({
	name: "string",
	category: "number.integer & number.safe",
	postCount: "0 <= number.integer <= 9007199254740991",
});
export type DanbooruTag = typeof danbooruTagSchema.infer;
export const danbooruTagSearchSchema = type({
	query: type("string.trim").to("1 <= string <= 100"),
});
export const danbooruPostRequestSchema = type({
	id: "1 <= number.integer <= 9007199254740991",
});
