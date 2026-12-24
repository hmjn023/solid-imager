import "@solid-imager/core/ark-config";
import {
	pixivBrowserFailureSchema,
	pixivBrowserTaskSchema,
	pixivUserIdSchema,
} from "@solid-imager/core/external-viewer";
import { type } from "arktype";

export const PIXIV_ORIGIN = "https://www.pixiv.net";
export const PIXIV_BROWSER_PORT = "pixiv-viewer";
export const PIXIV_BROWSER_PAGE = "src/popup/index.html";

export const pixivBrowserMessageSchema = type({ type: "'verify'" }).or({
	type: "'run'",
	task: pixivBrowserTaskSchema,
});
export type PixivBrowserMessage = typeof pixivBrowserMessageSchema.infer;

export const pixivBrowserAccountSchema = type({
	ok: "true",
	userId: pixivUserIdSchema,
}).or({
	ok: "false",
	code: pixivBrowserFailureSchema,
});
