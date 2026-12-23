import * as ark from "../../validation";

export const pixivCodeSchema = ark.object({
	code: ark.string().regex(/^[A-Za-z0-9_-]{22}$/),
});
export const pixivUserIdSchema = ark
	.string()
	.regex(/^[1-9]\d*$/)
	.max(30);
export const pixivSessionSecretSchema = ark
	.string()
	.regex(/^[A-Za-z0-9_-]{43}$/);
export const pixivViewerSessionSchema = ark.object({
	token: pixivSessionSecretSchema,
	userId: pixivUserIdSchema,
	expiresAt: ark.number().int().positive(),
	connection: ark.literal("browser").optional(),
});
export type PixivViewerSession = ark.Output<typeof pixivViewerSessionSchema>;

/** Cookie value as supplied by the browser, preserving percent escapes. */
export const pixivWebSessionSchema = ark
	.string()
	.max(512)
	.regex(/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/);

export function canTransferPixivSession(server: URL) {
	return (
		!server.username &&
		!server.password &&
		(server.protocol === "https:" ||
			(server.protocol === "http:" &&
				["localhost", "127.0.0.1", "[::1]"].includes(server.hostname)))
	);
}
