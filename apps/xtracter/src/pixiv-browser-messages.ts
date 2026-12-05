import {
	pixivBrowserFailureSchema,
	pixivBrowserTaskSchema,
	pixivUserIdSchema,
} from "@solid-imager/core/external-viewer";
import { z } from "zod";

export const PIXIV_ORIGIN = "https://www.pixiv.net";
export const PIXIV_BROWSER_PORT = "pixiv-viewer";
export const PIXIV_BROWSER_PAGE = "src/popup/index.html";

export const pixivBrowserMessageSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("verify") }),
	z.object({ type: z.literal("run"), task: pixivBrowserTaskSchema }),
]);
export type PixivBrowserMessage = z.infer<typeof pixivBrowserMessageSchema>;

export const pixivBrowserAccountSchema = z.discriminatedUnion("ok", [
	z.object({ ok: z.literal(true), userId: pixivUserIdSchema }),
	z.object({ ok: z.literal(false), code: pixivBrowserFailureSchema }),
]);
