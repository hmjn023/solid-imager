import "../../ark.config";
import { type } from "arktype";

export const pixivCodeSchema = type({
	code: /^[A-Za-z0-9_-]{22}$/,
});
export const pixivUserIdSchema = type("string <= 30").matching(/^[1-9]\d*$/);
export const pixivSessionSecretSchema = type(/^[A-Za-z0-9_-]{43}$/);
export const pixivViewerSessionSchema = type({
	token: pixivSessionSecretSchema,
	userId: pixivUserIdSchema,
	expiresAt: "1 <= number.integer <= 9007199254740991",
	"connection?": "'browser'",
});
export type PixivViewerSession = typeof pixivViewerSessionSchema.infer;

/** Cookie value as supplied by the browser, preserving percent escapes. */
export const pixivWebSessionSchema = type("string <= 512").matching(
	/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/,
);

export function canTransferPixivSession(server: URL) {
	return (
		!server.username &&
		!server.password &&
		(server.protocol === "https:" ||
			(server.protocol === "http:" &&
				["localhost", "127.0.0.1", "[::1]"].includes(server.hostname)))
	);
}
