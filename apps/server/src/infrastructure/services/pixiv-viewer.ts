import { ORPCError } from "@orpc/server";
import { createPixivService } from "@solid-imager/pixiv-client";
import {
	pixivArtworkSchema,
	pixivBookmarkStateSchema,
	pixivRelatedPageSchema,
	pixivSearchResultSchema,
	type PixivBookmarkChange,
	type PixivBookmarkFilter,
	type PixivBookmarksRequest,
	type PixivFeed,
} from "@solid-imager/core/external-viewer";
import * as ark from "@solid-imager/core/validation";
import { pixivSessions, readPixivBookmarkToken } from "./pixiv-sessions";

const cardsSchema = pixivSearchResultSchema.pick({
	posts: true,
	hasNextPage: true,
});
const bookmarkTagsSchema = ark.array(ark.string());

export function pixivViewerService(token?: string, signal?: AbortSignal) {
	const account = token ? pixivSessions.account(token) : undefined;
	const browser = account?.browser;
	if (browser) {
		return {
			getPost: (id: number) =>
				browser.call(
					{ operation: "artwork", input: { id } },
					pixivArtworkSchema,
					signal,
				),
			related: (id: number, ids?: number[]) =>
				browser.call(
					{ operation: "related", input: { id, ids } },
					pixivRelatedPageSchema,
					signal,
				),
			search: (word: string, page: number, feed?: PixivFeed) =>
				browser.call(
					{ operation: "search", input: { word, page, feed } },
					cardsSchema,
					signal,
				),
			userWorks: (userId: string, page: number) =>
				browser.call(
					{ operation: "userWorks", input: { userId, page } },
					cardsSchema,
					signal,
				),
			bookmarks: (input: PixivBookmarksRequest) =>
				browser.call(
					{ operation: "bookmarks", input },
					pixivSearchResultSchema,
					signal,
				),
			bookmarkTags: (visibility: PixivBookmarkFilter["visibility"]) =>
				browser.call(
					{ operation: "bookmarkTags", input: { visibility } },
					bookmarkTagsSchema,
					signal,
				),
			bookmarkState: (id: number) =>
				browser.call(
					{ operation: "bookmarkState", input: { id } },
					pixivBookmarkStateSchema,
					signal,
				),
			setBookmark: (input: PixivBookmarkChange) =>
				browser.call(
					{ operation: "setBookmark", input },
					pixivBookmarkStateSchema,
					signal,
				),
		};
	}
	const service = createPixivService(fetch, { sessionId: account?.sessionId });
	const requireAccount = () => {
		if (!account?.sessionId)
			throw new ORPCError("UNAUTHORIZED", {
				message: "pixiv にログインしてください。",
			});
		return account;
	};
	return {
		...service,
		bookmarks: (input: PixivBookmarksRequest) =>
			service.bookmarks(requireAccount().userId, input),
		bookmarkTags: (visibility: PixivBookmarkFilter["visibility"]) =>
			service.bookmarkTags(requireAccount().userId, visibility),
		bookmarkState: (id: number) => {
			requireAccount();
			return service.bookmarkState(id);
		},
		setBookmark: (input: PixivBookmarkChange) => {
			const { userId, sessionId } = requireAccount();
			return service.setBookmark(userId, input, async () => {
				const csrfToken = await readPixivBookmarkToken(sessionId, userId);
				pixivSessions.account(token ?? "");
				return csrfToken;
			});
		},
	};
}
