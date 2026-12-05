import { z } from "zod";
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
const operationSchema = z.discriminatedUnion("operation", [
	z.object({ operation: z.literal("account") }),
	z.object({ operation: z.literal("artwork"), input: artworkIdSchema }),
	z.object({
		operation: z.literal("related"),
		input: pixivRelatedRequestSchema,
	}),
	z.object({
		operation: z.literal("search"),
		input: z.object({
			word: z.string().max(4000),
			page: pageSchema,
			feed: pixivFeedSchema.optional(),
		}),
	}),
	z.object({
		operation: z.literal("userWorks"),
		input: z.object({ userId: pixivUserIdSchema, page: pageSchema }),
	}),
	z.object({
		operation: z.literal("bookmarks"),
		input: pixivBookmarksRequestSchema,
	}),
	z.object({
		operation: z.literal("bookmarkTags"),
		input: z.object({ visibility: pixivBookmarkVisibilitySchema }),
	}),
	z.object({ operation: z.literal("bookmarkState"), input: artworkIdSchema }),
	z.object({
		operation: z.literal("setBookmark"),
		input: pixivBookmarkChangeSchema,
	}),
]);
export type PixivBrowserOperation = z.infer<typeof operationSchema>;
export const pixivBrowserTaskSchema = z.object({
	id: z.uuid(),
	request: operationSchema,
});

export const pixivBrowserFailureSchema = z.enum([
	"UNAUTHORIZED",
	"BLOCKED",
	"TOO_MANY_REQUESTS",
	"NOT_FOUND",
	"FORBIDDEN",
	"CONFLICT",
	"BAD_GATEWAY",
]);
export type PixivBrowserFailure = z.infer<typeof pixivBrowserFailureSchema>;
export function endsPixivBrowserConnection(code: PixivBrowserFailure) {
	return (
		code === "UNAUTHORIZED" ||
		code === "BLOCKED" ||
		code === "TOO_MANY_REQUESTS"
	);
}

export const pixivBrowserResultSchema = z.object({
	id: z.uuid(),
	result: z.discriminatedUnion("ok", [
		z.object({ ok: z.literal(true), data: z.unknown() }),
		z.object({ ok: z.literal(false), code: pixivBrowserFailureSchema }),
	]),
});
export type PixivBrowserResult = z.infer<typeof pixivBrowserResultSchema>;

export const pixivBrowserIssueSchema = z.object({ userId: pixivUserIdSchema });
export const pixivBrowserCredentialsSchema = pixivCodeSchema.extend({
	key: pixivSessionSecretSchema,
});
export const pixivBrowserPollInputSchema = z.object({
	result: pixivBrowserResultSchema.optional(),
});
export const pixivBrowserPollOutputSchema = z.object({
	state: z.enum(["waiting", "connected", "closed"]),
	task: pixivBrowserTaskSchema.nullable(),
});
