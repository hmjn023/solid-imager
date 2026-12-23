import { ORPCError } from "@orpc/client";
import { pixivUserIdSchema } from "@solid-imager/core/external-viewer";
import * as ark from "@solid-imager/core/validation";

const PIXIV_ACCOUNT_URL = "https://www.pixiv.net/ajax/user/self";
const accountResponse = ark.object({
	userData: ark
		.object({
			id: ark
				.union([ark.string(), ark.number().int().positive()])
				.transform(String)
				.pipe(pixivUserIdSchema),
		})
		.nullable(),
	token: ark
		.string()
		.regex(/^[\x21-\x7e]{1,512}$/)
		.optional()
		.catch(undefined),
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
	const data = accountResponse.safeParse(
		await response.json().catch(() => undefined),
	);
	if (!data.success)
		throw new ORPCError("BAD_GATEWAY", {
			message:
				"pixiv の応答からログイン状態とユーザー ID を確認できませんでした。",
		});
	const { userData, token } = data.data;
	if (userData === null) throw new ORPCError("UNAUTHORIZED");
	return { userId: userData.id, csrfToken: token };
}
