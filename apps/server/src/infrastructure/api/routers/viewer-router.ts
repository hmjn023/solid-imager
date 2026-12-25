import { danbooruSearchSchema } from "@solid-imager/core/danbooru";
import { implement, ORPCError } from "@orpc/server";
import { viewerContract } from "@solid-imager/core/contract";
import { serveDanbooruThumbnail } from "~/infrastructure/services/danbooru-thumbnail";
import {
	danbooruService,
	DanbooruRequestError,
} from "~/infrastructure/services/danbooru-service";
import {
	pixivBearerToken,
	pixivSessions,
} from "~/infrastructure/services/pixiv-sessions";
import { pixivViewerService } from "~/infrastructure/services/pixiv-viewer";
import { servePixivAnimation } from "~/infrastructure/services/pixiv-animation";
import { servePixivImage } from "~/infrastructure/services/pixiv-image";
import {
	resolvePixivQuery,
	suggestViewerTags,
} from "~/infrastructure/services/viewer-tags";
type ViewerContext = { pixivAuthorization?: string };
const os = implement(viewerContract).$context<ViewerContext>();
const service = (context: ViewerContext, signal?: AbortSignal) =>
	pixivViewerService(pixivBearerToken(context.pixivAuthorization), signal);
async function readViewer<T>(operation: () => Promise<T>): Promise<T> {
	try {
		return await operation();
	} catch (error) {
		if (error instanceof ORPCError) throw error;
		if (error instanceof DanbooruRequestError)
			throw new ORPCError(
				error.status === 429
					? "TOO_MANY_REQUESTS"
					: error.status === 422
						? "BAD_REQUEST"
						: "BAD_GATEWAY",
				{ message: error.message },
			);
		throw new ORPCError("BAD_GATEWAY", {
			message: "外部サイトの応答を読み取れませんでした。",
		});
	}
}

const VIEWER_MEDIA_ERRORS: Partial<Record<number, string>> = {
	400: "BAD_REQUEST",
	401: "UNAUTHORIZED",
	404: "NOT_FOUND",
	429: "TOO_MANY_REQUESTS",
	502: "BAD_GATEWAY",
};

async function viewerMediaResponse(operation: Promise<Response>) {
	const response = await operation;
	if (!response.ok) {
		throw new ORPCError(VIEWER_MEDIA_ERRORS[response.status] ?? "BAD_GATEWAY", {
			message: response.body ? await response.text() : undefined,
		});
	}
	if (!response.body) throw new ORPCError("BAD_GATEWAY");
	return { headers: Object.fromEntries(response.headers), body: response.body };
}

export const viewerRouter = os.router({
	pixivImage: os.pixivImage.handler(({ input, signal }) =>
		viewerMediaResponse(servePixivImage(input.url, signal)),
	),
	pixivAnimation: os.pixivAnimation.handler(({ input, context }) =>
		viewerMediaResponse(
			servePixivAnimation(input.id, context.pixivAuthorization),
		),
	),
	danbooruThumbnail: os.danbooruThumbnail.handler(({ input, signal }) =>
		viewerMediaResponse(serveDanbooruThumbnail(input.url, signal)),
	),
	issuePixivCode: os.issuePixivCode.handler(({ input }) =>
		pixivSessions.issue(input.sessionId),
	),
	issuePixivBrowserCode: os.issuePixivBrowserCode.handler(({ input }) =>
		pixivSessions.issueBrowser(input.userId),
	),
	pollPixivBrowser: os.pollPixivBrowser.handler(({ input, context, signal }) =>
		pixivSessions
			.browser(pixivBearerToken(context.pixivAuthorization) ?? "")
			.poll(input.result, signal),
	),
	closePixivBrowser: os.closePixivBrowser.handler(({ context }) => {
		pixivSessions.closeBrowser(
			pixivBearerToken(context.pixivAuthorization) ?? "",
		);
		return null;
	}),
	loginPixiv: os.loginPixiv.handler(({ input }) =>
		pixivSessions.login(input.code),
	),
	checkPixivSession: os.checkPixivSession.handler(({ context, signal }) =>
		pixivSessions.check(
			pixivBearerToken(context.pixivAuthorization) ?? "",
			signal,
		),
	),
	logoutPixiv: os.logoutPixiv.handler(({ context }) => {
		pixivSessions.logout(pixivBearerToken(context.pixivAuthorization) ?? "");
		return null;
	}),
	pixivBookmarks: os.pixivBookmarks.handler(({ input, context, signal }) =>
		readViewer(() => service(context, signal).bookmarks(input)),
	),
	pixivBookmarkTags: os.pixivBookmarkTags.handler(
		({ input, context, signal }) =>
			readViewer(() => service(context, signal).bookmarkTags(input.visibility)),
	),
	pixivBookmarkState: os.pixivBookmarkState.handler(
		({ input, context, signal }) =>
			readViewer(() => service(context, signal).bookmarkState(input.id)),
	),
	setPixivBookmark: os.setPixivBookmark.handler(({ input, context, signal }) =>
		readViewer(() => service(context, signal).setBookmark(input)),
	),
	search: os.search.handler(({ input, context, signal }) =>
		readViewer(async () => {
			if (input.provider === "danbooru")
				return {
					provider: "danbooru" as const,
					...(await danbooruService.search(danbooruSearchSchema.assert(input))),
				};
			if (input.pixivUserId)
				return {
					provider: "pixiv" as const,
					word: "",
					mappings: [],
					...(await service(context, signal).userWorks(
						input.pixivUserId,
						input.page,
					)),
				};
			const query = input.literalPixivTag
				? { word: input.tags, mappings: [] }
				: await resolvePixivQuery(input.tags, input.choices);
			return {
				provider: "pixiv" as const,
				...query,
				...(await service(context, signal).search(
					query.word,
					input.page,
					input.pixivFeed,
				)),
			};
		}),
	),
	suggestTags: os.suggestTags.handler(({ input }) =>
		readViewer(() => suggestViewerTags(input.query)),
	),
	pixivRelatedPage: os.pixivRelatedPage.handler(({ input, context, signal }) =>
		readViewer(() => service(context, signal).related(input.id, input.ids)),
	),
	pixivRelated: os.pixivRelated.handler(({ input, context, signal }) =>
		readViewer(
			async () => (await service(context, signal).related(input.id)).posts,
		),
	),
	pixivArtwork: os.pixivArtwork.handler(({ input, context, signal }) =>
		readViewer(() => service(context, signal).getPost(input.id)),
	),
});
