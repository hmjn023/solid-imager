import "../../ark.config";
import { type } from "arktype";
import { isPlainObject, uuidSchema } from "../shared/primitives";
import {
	pixivBookmarkChangeSchema,
	pixivCardIdSchema,
	pixivRelatedRequestSchema,
} from "./pixiv";
import {
	pixivCodeSchema,
	pixivSessionSecretSchema,
	pixivUserIdSchema,
} from "./pixiv-session";
import {
	externalSearchPageSchema,
	pixivBookmarkVisibilitySchema,
	pixivBookmarksRequestSchema,
	pixivFeedSchema,
} from "./search";

const artworkIdSchema = type({ id: pixivCardIdSchema });

// The extension accepts Viewer operations; upstream paths, headers and methods
// are selected by the packaged Pixiv client within the Pixiv tab.
const operationSchema = type({ operation: "'account'" })
	.or({ operation: "'artwork'", input: artworkIdSchema })
	.or({
		operation: "'related'",
		input: pixivRelatedRequestSchema,
	})
	.or({
		operation: "'search'",
		input: {
			word: "string <= 4000",
			page: externalSearchPageSchema.default(1),
			"feed?": pixivFeedSchema,
		},
	})
	.or({
		operation: "'userWorks'",
		input: {
			userId: pixivUserIdSchema,
			page: externalSearchPageSchema.default(1),
		},
	})
	.or({
		operation: "'bookmarks'",
		input: pixivBookmarksRequestSchema,
	})
	.or({
		operation: "'bookmarkTags'",
		input: { visibility: pixivBookmarkVisibilitySchema },
	})
	.or({
		operation: "'bookmarkState'",
		input: artworkIdSchema,
	})
	.or({
		operation: "'setBookmark'",
		input: pixivBookmarkChangeSchema,
	});
export type PixivBrowserOperation = typeof operationSchema.infer;
export const pixivBrowserTaskSchema = type({
	id: uuidSchema,
	request: operationSchema,
});

export const pixivBrowserFailureSchema = type(
	"'UNAUTHORIZED' | 'BLOCKED' | 'TOO_MANY_REQUESTS' | 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT' | 'BAD_GATEWAY'",
);
export type PixivBrowserFailure = typeof pixivBrowserFailureSchema.infer;
export function endsPixivBrowserConnection(code: PixivBrowserFailure) {
	return (
		code === "UNAUTHORIZED" ||
		code === "BLOCKED" ||
		code === "TOO_MANY_REQUESTS"
	);
}

const pixivBrowserResultOutcomeSchema = type({
	ok: "true",
	data: "unknown",
}).or({
	ok: "false",
	code: pixivBrowserFailureSchema,
});

export const pixivBrowserResultSchema = type({
	id: uuidSchema,
	result: pixivBrowserResultOutcomeSchema,
});
export type PixivBrowserResult = typeof pixivBrowserResultSchema.infer;

export const pixivBrowserIssueSchema = type({
	userId: pixivUserIdSchema,
});
export const pixivBrowserCredentialsSchema = pixivCodeSchema.merge({
	key: pixivSessionSecretSchema,
});
export const pixivBrowserPollInputSchema = type({
	"result?": pixivBrowserResultSchema,
}).narrow(isPlainObject);
export const pixivBrowserPollOutputSchema = type({
	state: "'waiting' | 'connected' | 'closed'",
	task: pixivBrowserTaskSchema.or("null"),
});
