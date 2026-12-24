import "@solid-imager/core/ark-config";
import { ORPCError } from "@orpc/client";
import { pixivUserIdSchema } from "@solid-imager/core/external-viewer";
import { type } from "arktype";

const PIXIV_ACCOUNT_URL = "https://www.pixiv.net/ajax/user/self";
const csrfTokenPattern = /^[\x21-\x7e]{1,512}$/;

function parseOptionalCsrfToken(value: unknown): string | undefined {
	return typeof value === "string" && csrfTokenPattern.test(value)
		? value
		: undefined;
}

const accountUserDataSchema = type({
	id: type("string | (1 <= number.integer <= 9007199254740991)")
		.pipe(String)
		.to(pixivUserIdSchema),
});

const accountResponse = type({
	userData: accountUserDataSchema.or("null"),
	"token?": type("unknown").pipe(parseOptionalCsrfToken),
});

export async function readPixivWebAccount(
	fetchAccount: (url: string, init: RequestInit) => Promise<Response>,
	connectionError: string,
) {
	let response: Response;
	try {
		// Pixiv's web client uses this endpoint to initialize the current account.
		response = await fetchAccount(PIXIV_ACCOUNT_URL, {
			headers: { Accept: "application/json" },
			redirect: "manual",
			signal: AbortSignal.timeout(10_000),
		});
	} catch {
		throw new ORPCError("BAD_GATEWAY", { message: connectionError });
	}
	if (!response.ok) {
		void response.body?.cancel().catch(() => {});
		const location = response.headers.get("location");
		if (
			response.status === 401 ||
			response.type === "opaqueredirect" ||
			(response.status >= 300 &&
				response.status < 400 &&
				location &&
				URL.parse(location, PIXIV_ACCOUNT_URL)?.origin ===
					"https://accounts.pixiv.net")
		)
			throw new ORPCError("UNAUTHORIZED");
		throw new ORPCError(
			response.status === 429 ? "TOO_MANY_REQUESTS" : "BAD_GATEWAY",
			{
				message: `pixiv がログイン確認リクエストに HTTP ${response.status} を返しました。`,
			},
		);
	}
	const data = accountResponse(await response.json().catch(() => undefined));
	if (data instanceof type.errors)
		throw new ORPCError("BAD_GATEWAY", {
			message:
				"pixiv の応答からログイン状態とユーザー ID を確認できませんでした。",
		});
	const { userData, token } = data;
	if (userData === null) throw new ORPCError("UNAUTHORIZED");
	return { userId: userData.id, csrfToken: token };
}
