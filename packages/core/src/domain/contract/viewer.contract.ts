import "../../ark.config";
import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { type } from "arktype";
import {
	danbooruSearchResultSchema,
	danbooruTagSearchSchema,
	danbooruPostRequestSchema,
	danbooruThumbnailUrlSchema,
} from "../danbooru/schemas";
import {
	pixivBookmarksRequestSchema,
	pixivBookmarkVisibilitySchema,
	viewerRequestSchema,
	viewerTagSchema,
} from "../external-viewer/search";
import {
	pixivCardSchema,
	pixivBookmarkChangeSchema,
	pixivBookmarkStateSchema,
	pixivRelatedRequestSchema,
	pixivRelatedPageSchema,
	pixivArtworkSchema,
	pixivImageUrlSchema,
	pixivSearchResultSchema,
} from "../external-viewer/pixiv";
import { omitFromMcp, omitFromOpenApi } from "./publication";
import { binaryResponseBody } from "./binary-response";
import {
	DANBOORU_THUMBNAIL_ROUTE,
	PIXIV_ANIMATION_ROUTE,
	PIXIV_IMAGE_ROUTE,
} from "./http-paths";
import {
	pixivCodeSchema,
	pixivViewerSessionSchema,
	pixivWebSessionSchema,
} from "../external-viewer/pixiv-session";
import {
	pixivBrowserCredentialsSchema,
	pixivBrowserIssueSchema,
	pixivBrowserPollInputSchema,
	pixivBrowserPollOutputSchema,
} from "../external-viewer/pixiv-browser";

const pixivAccountProcedure = oc.meta(omitFromOpenApi).meta(omitFromMcp);

const viewerMediaHeadersSchema = type({
	"cache-control?": "string",
	"content-length?": "string",
	"content-type?": "string",
	"x-content-type-options?": "string",
});

export const viewerContract = {
	pixivImage: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: PIXIV_IMAGE_ROUTE,
				tags: ["External Viewer"],
				summary: "Pixiv の画像を取得",
				outputStructure: "detailed",
			}),
		)
		.input(type({ url: pixivImageUrlSchema }))
		.output(
			type({
				headers: viewerMediaHeadersSchema,
				body: binaryResponseBody("image/*"),
			}),
		),
	pixivAnimation: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: PIXIV_ANIMATION_ROUTE,
				tags: ["External Viewer"],
				summary: "Pixiv のうごイラを MP4 で取得",
				outputStructure: "detailed",
			}),
		)
		.input(danbooruPostRequestSchema)
		.output(
			type({
				headers: viewerMediaHeadersSchema,
				body: binaryResponseBody("video/mp4"),
			}),
		),
	danbooruThumbnail: oc
		.meta(omitFromMcp)
		.meta(
			openapi({
				method: "GET",
				path: DANBOORU_THUMBNAIL_ROUTE,
				tags: ["External Viewer"],
				summary: "Danbooru のサムネイルを取得",
				outputStructure: "detailed",
			}),
		)
		.input(type({ url: danbooruThumbnailUrlSchema }))
		.output(
			type({
				headers: viewerMediaHeadersSchema,
				body: binaryResponseBody("image/*"),
			}),
		),
	issuePixivCode: pixivAccountProcedure
		.meta(openapi({ method: "POST", path: "/viewer/pixiv/session-codes" }))
		.input(type({ sessionId: pixivWebSessionSchema }))
		.output(pixivCodeSchema),
	issuePixivBrowserCode: pixivAccountProcedure
		.meta(openapi({ method: "POST", path: "/viewer/pixiv/browser/codes" }))
		.input(pixivBrowserIssueSchema)
		.output(pixivBrowserCredentialsSchema),
	pollPixivBrowser: pixivAccountProcedure
		.meta(openapi({ method: "POST", path: "/viewer/pixiv/browser/poll" }))
		.input(pixivBrowserPollInputSchema)
		.output(pixivBrowserPollOutputSchema),
	closePixivBrowser: pixivAccountProcedure
		.meta(openapi({ method: "DELETE", path: "/viewer/pixiv/browser" }))
		.output(type("null")),
	loginPixiv: pixivAccountProcedure
		.meta(openapi({ method: "POST", path: "/viewer/pixiv/session" }))
		.input(pixivCodeSchema)
		.output(pixivViewerSessionSchema),
	checkPixivSession: pixivAccountProcedure
		.meta(openapi({ method: "GET", path: "/viewer/pixiv/session" }))
		.output(type({ userId: "string" })),
	logoutPixiv: pixivAccountProcedure
		.meta(openapi({ method: "DELETE", path: "/viewer/pixiv/session" }))
		.output(type("null")),
	pixivBookmarks: pixivAccountProcedure
		.meta(openapi({ method: "GET", path: "/viewer/pixiv/bookmarks" }))
		.input(pixivBookmarksRequestSchema)
		.output(pixivSearchResultSchema),
	pixivBookmarkTags: pixivAccountProcedure
		.meta(openapi({ method: "GET", path: "/viewer/pixiv/bookmarks/tags" }))
		.input(type({ visibility: pixivBookmarkVisibilitySchema }))
		.output(type("string[]")),
	pixivBookmarkState: pixivAccountProcedure
		.meta(openapi({ method: "GET", path: "/viewer/pixiv/posts/{id}/bookmark" }))
		.input(danbooruPostRequestSchema)
		.output(pixivBookmarkStateSchema),
	setPixivBookmark: pixivAccountProcedure
		.meta(openapi({ method: "PUT", path: "/viewer/pixiv/posts/{id}/bookmark" }))
		.input(pixivBookmarkChangeSchema)
		.output(pixivBookmarkStateSchema),
	search: oc
		.meta(
			openapi({
				method: "POST",
				path: "/viewer/search",
				tags: ["External Viewer"],
				summary: "共通タグ式で外部サイトを検索",
			}),
		)
		.input(viewerRequestSchema)
		.output(
			danbooruSearchResultSchema
				.merge({
					provider: "'danbooru'",
				})
				.or(pixivSearchResultSchema),
		),
	suggestTags: oc
		.meta(
			openapi({
				method: "GET",
				path: "/viewer/tags/suggestions",
				tags: ["External Viewer"],
				summary: "共通の Danbooru タグ候補",
			}),
		)
		.input(danbooruTagSearchSchema)
		.output(viewerTagSchema.array()),
	pixivRelatedPage: oc
		.meta(
			openapi({
				method: "GET",
				path: "/viewer/pixiv/posts/{id}/related-page",
				tags: ["External Viewer"],
				summary: "pixiv の関連作品を追加取得",
			}),
		)
		.input(pixivRelatedRequestSchema)
		.output(pixivRelatedPageSchema),
	pixivRelated: oc
		.meta(
			openapi({
				method: "GET",
				path: "/viewer/pixiv/posts/{id}/related",
				tags: ["External Viewer"],
				summary: "pixiv の関連作品を取得",
			}),
		)
		.input(danbooruPostRequestSchema)
		.output(pixivCardSchema.array()),
	pixivArtwork: oc
		.meta(
			openapi({
				method: "GET",
				path: "/viewer/pixiv/posts/{id}",
				tags: ["External Viewer"],
				summary: "pixiv の作品とページを取得",
			}),
		)
		.input(danbooruPostRequestSchema)
		.output(pixivArtworkSchema),
};
