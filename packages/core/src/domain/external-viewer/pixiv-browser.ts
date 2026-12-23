import * as ark from "../../validation";
import {
	pixivCardSchema,
	pixivBookmarkChangeSchema,
	pixivRelatedRequestSchema,
} from "./pixiv";
import {
	pixivCodeSchema,
	pixivSessionSecretSchema,
	pixivUserIdSchema,
} from "./pixiv-session";
import {
	externalSearchSchema,
	pixivBookmarkVisibilitySchema,
	pixivBookmarksRequestSchema,
	pixivFeedSchema,
} from "./search";

const artworkIdSchema = pixivCardSchema.pick({ id: true });
const pageSchema = externalSearchSchema.shape.page;

// The extension accepts Viewer operations; upstream paths, headers and methods
// are selected by the packaged Pixiv client within the Pixiv tab.
const operationSchema = ark.discriminatedUnion("operation", [
	ark.object({ operation: ark.literal("account") }),
	ark.object({ operation: ark.literal("artwork"), input: artworkIdSchema }),
	ark.object({
		operation: ark.literal("related"),
		input: pixivRelatedRequestSchema,
	}),
	ark.object({
		operation: ark.literal("search"),
		input: ark.object({
			word: ark.string().max(4000),
			page: pageSchema,
			feed: pixivFeedSchema.optional(),
		}),
	}),
	ark.object({
		operation: ark.literal("userWorks"),
		input: ark.object({ userId: pixivUserIdSchema, page: pageSchema }),
	}),
	ark.object({
		operation: ark.literal("bookmarks"),
		input: pixivBookmarksRequestSchema,
	}),
	ark.object({
		operation: ark.literal("bookmarkTags"),
		input: ark.object({ visibility: pixivBookmarkVisibilitySchema }),
	}),
	ark.object({
		operation: ark.literal("bookmarkState"),
		input: artworkIdSchema,
	}),
	ark.object({
		operation: ark.literal("setBookmark"),
		input: pixivBookmarkChangeSchema,
	}),
]);
export type PixivBrowserOperation = ark.Output<typeof operationSchema>;
export const pixivBrowserTaskSchema = ark.object({
	id: ark.uuid(),
	request: operationSchema,
});

export const pixivBrowserFailureSchema = ark.enum([
	"UNAUTHORIZED",
	"BLOCKED",
	"TOO_MANY_REQUESTS",
	"NOT_FOUND",
	"FORBIDDEN",
	"CONFLICT",
	"BAD_GATEWAY",
]);
export type PixivBrowserFailure = ark.Output<typeof pixivBrowserFailureSchema>;
export function endsPixivBrowserConnection(code: PixivBrowserFailure) {
	return (
		code === "UNAUTHORIZED" ||
		code === "BLOCKED" ||
		code === "TOO_MANY_REQUESTS"
	);
}

export const pixivBrowserResultSchema = ark.object({
	id: ark.uuid(),
	result: ark.discriminatedUnion("ok", [
		ark.object({ ok: ark.literal(true), data: ark.unknown() }),
		ark.object({ ok: ark.literal(false), code: pixivBrowserFailureSchema }),
	]),
});
export type PixivBrowserResult = ark.Output<typeof pixivBrowserResultSchema>;

export const pixivBrowserIssueSchema = ark.object({
	userId: pixivUserIdSchema,
});
export const pixivBrowserCredentialsSchema = pixivCodeSchema.extend({
	key: pixivSessionSecretSchema,
});
export const pixivBrowserPollInputSchema = ark.object({
	result: pixivBrowserResultSchema.optional(),
});
export const pixivBrowserPollOutputSchema = ark.object({
	state: ark.enum(["waiting", "connected", "closed"]),
	task: pixivBrowserTaskSchema.nullable(),
});
