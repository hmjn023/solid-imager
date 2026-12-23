import {
	pixivBrowserFailureSchema,
	pixivBrowserTaskSchema,
	pixivUserIdSchema,
} from "@solid-imager/core/external-viewer";
import * as ark from "@solid-imager/core/validation";

export const PIXIV_ORIGIN = "https://www.pixiv.net";
export const PIXIV_BROWSER_PORT = "pixiv-viewer";
export const PIXIV_BROWSER_PAGE = "src/popup/index.html";

export const pixivBrowserMessageSchema = ark.discriminatedUnion("type", [
	ark.object({ type: ark.literal("verify") }),
	ark.object({ type: ark.literal("run"), task: pixivBrowserTaskSchema }),
]);
export type PixivBrowserMessage = ark.Output<typeof pixivBrowserMessageSchema>;

export const pixivBrowserAccountSchema = ark.discriminatedUnion("ok", [
	ark.object({ ok: ark.literal(true), userId: pixivUserIdSchema }),
	ark.object({ ok: ark.literal(false), code: pixivBrowserFailureSchema }),
]);
