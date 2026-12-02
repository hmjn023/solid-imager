import { randomBytes } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

const loginRequired = () =>
	new ORPCError("UNAUTHORIZED", {
		message: "pixiv のログインが切れました。接続コードを取得し直してください。",
	});

const accountId = z
	.union([z.string(), z.number()])
	.transform(String)
	.pipe(z.string().regex(/^[1-9]\d*$/));
const optionalToken = z.string().optional().catch(undefined);
const accountPage = z.object({
	props: z.object({
		pageProps: z.object({
			isLoggedIn: z.boolean().optional(),
			token: optionalToken,
			gaUserData: z
				.object({
					login: z.boolean().optional().catch(undefined),
					userId: accountId.optional().catch(undefined),
				})
				.optional()
				.catch(undefined),
			serverSerializedPreloadedState: z.string().optional().catch(undefined),
		}),
	}),
});

const accountState = z.object({
	api: z.object({ token: optionalToken }).optional().catch(undefined),
	userData: z
		.object({ self: z.object({ id: accountId }).nullish() })
		.optional()
		.catch(undefined),
});

type FetchAccountPage = (url: string, init: RequestInit) => Promise<Response>;

async function fetchAccountPage(
	path: string,
	sessionId: string,
	fetchPage: FetchAccountPage,
	signal: AbortSignal,
) {
	let url = new URL(path, "https://www.pixiv.net/");
	for (let hop = 0; hop < 4; hop++) {
		const response = await fetchPage(url.href, {
			headers: {
				Accept: "text/html",
				Cookie: "PHPSESSID=" + sessionId,
				"Cache-Control": "no-cache",
			},
			redirect: "manual",
			signal,
		});
		if (![301, 302, 303, 307, 308].includes(response.status)) return response;
		await response.body?.cancel();
		const location = response.headers.get("location");
		if (!location) throw new Error("Missing redirect location");
		const next = new URL(location, url);
		if (next.origin === "https://accounts.pixiv.net") throw loginRequired();
		if (next.origin !== url.origin || next.username || next.password)
			throw new Error("Unexpected pixiv redirect");
		url = next;
	}
	throw new Error("Too many pixiv redirects");
}

function parsePageJson(value?: string): unknown {
	if (value === undefined) return undefined;
	try {
		return JSON.parse(value);
	} catch {
		return undefined;
	}
}

function readAccountFromHtml(html: string) {
	const json =
		/<script\b[^>]*\sid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/.exec(
			html,
		)?.[1];
	const parsed = accountPage.safeParse(parsePageJson(json));
	if (!parsed.success) return;
	const page = parsed.data.props.pageProps;
	const isLoggedIn = page.isLoggedIn ?? page.gaUserData?.login;
	if (isLoggedIn === false) throw loginRequired();
	const state = accountState.safeParse(
		parsePageJson(page.serverSerializedPreloadedState),
	).data;
	const selfId = state?.userData?.self?.id;
	const userId = selfId ?? (isLoggedIn ? page.gaUserData?.userId : undefined);
	if (userId) return { userId, csrfToken: page.token || state?.api?.token };
}

async function readPixivAccount(
	sessionId: string,
	fetchPage: FetchAccountPage = fetch,
) {
	const signal = AbortSignal.timeout(10_000);
	// The rankings page provides a separate source of account state.
	for (const path of ["/", "/ranking.php"]) {
		try {
			const response = await fetchAccountPage(
				path,
				sessionId,
				fetchPage,
				signal,
			);
			if (response.status === 401) throw loginRequired();
			if (path === "/" && response.status === 403) {
				await response.body?.cancel();
				continue;
			}
			if (!response.ok)
				throw new ORPCError("BAD_GATEWAY", {
					message: `pixiv がログイン確認リクエストに HTTP ${response.status} を返しました。`,
				});
			const account = readAccountFromHtml(await response.text());
			if (account) return account;
		} catch (error) {
			if (error instanceof ORPCError) throw error;
			throw new ORPCError("BAD_GATEWAY", {
				message:
					"Solid Imager サーバーから pixiv のログイン確認ページを取得できませんでした。",
			});
		}
	}
	throw new ORPCError("BAD_GATEWAY", {
		message:
			"pixiv の応答からログイン状態とユーザー ID を確認できませんでした。",
	});
}

export async function verifyPixivAccount(
	sessionId: string,
	fetchPage: FetchAccountPage = fetch,
) {
	return (await readPixivAccount(sessionId, fetchPage)).userId;
}

export async function readPixivBookmarkToken(
	sessionId: string,
	expectedUserId: string,
	fetchPage: FetchAccountPage = fetch,
) {
	const { userId, csrfToken } = await readPixivAccount(sessionId, fetchPage);
	if (userId !== expectedUserId) throw loginRequired();
	if (!csrfToken || !/^[\x21-\x7e]{1,512}$/.test(csrfToken))
		throw new ORPCError("BAD_GATEWAY", {
			message: "pixiv のブックマーク操作に必要な情報を取得できませんでした。",
		});
	return csrfToken;
}

type Entry = { sessionId: string; userId: string; expiresAt: number };

const MAX_ENTRIES = 256;
const MAX_ENTRIES_PER_ACCOUNT = 8;

export function createPixivSessions(
	verify = verifyPixivAccount,
	now = Date.now,
) {
	const codes = new Map<string, Entry>();
	const sessions = new Map<string, Entry>();
	const read = (map: Map<string, Entry>, key: string) => {
		const entry = map.get(key);
		if (entry && entry.expiresAt > now()) return entry;
		map.delete(key);
	};
	// Discard expired credentials even when no client makes another request.
	let sweep: ReturnType<typeof setInterval> | undefined;
	const insert = (map: Map<string, Entry>, key: string, entry: Entry) => {
		let accountEntries = 0;
		for (const existingKey of map.keys()) {
			if (read(map, existingKey)?.userId === entry.userId) accountEntries++;
		}
		if (accountEntries >= MAX_ENTRIES_PER_ACCOUNT)
			throw new ORPCError("TOO_MANY_REQUESTS", {
				message:
					map === codes
						? "このアカウントの未使用の接続コードが上限に達しました。発行済みのコードを使うか、期限切れを待ってください。"
						: "このアカウントの接続数が上限に達しました。使用していない Viewer からログアウトしてください。",
			});
		if (map.size >= MAX_ENTRIES)
			throw new ORPCError("TOO_MANY_REQUESTS", {
				message: "接続数の上限に達しました。",
			});
		map.set(key, entry);
		sweep ??= setInterval(() => {
			for (const entries of [codes, sessions])
				for (const k of entries.keys()) read(entries, k);
			if (!codes.size && !sessions.size) {
				clearInterval(sweep);
				sweep = undefined;
			}
		}, 60_000).unref();
	};
	const get = (token: string) => {
		const entry = read(sessions, token);
		if (!entry) throw loginRequired();
		return entry;
	};
	return {
		async issue(sessionId: string) {
			const userId = await verify(sessionId);
			const code = randomBytes(16).toString("base64url");
			insert(codes, code, { userId, sessionId, expiresAt: now() + 300_000 });
			return { code };
		},
		login(code: string) {
			const entry = read(codes, code);
			if (!entry)
				throw new ORPCError("BAD_REQUEST", {
					message: "接続コードが無効か、有効期限が切れています。",
				});
			const token = randomBytes(32).toString("base64url"),
				expiresAt = now() + 12 * 60 * 60 * 1000;
			insert(sessions, token, { ...entry, expiresAt });
			codes.delete(code);
			return { token, expiresAt, userId: entry.userId };
		},
		async check(token: string) {
			const entry = get(token);
			try {
				if ((await verify(entry.sessionId)) !== entry.userId)
					throw loginRequired();
			} catch (error) {
				if (error instanceof ORPCError && error.code === "UNAUTHORIZED")
					sessions.delete(token);
				throw error;
			}
			return { userId: get(token).userId };
		},
		credential: (token?: string) =>
			token === undefined ? undefined : get(token).sessionId,
		account: (token: string) => get(token),
		logout: (token: string) => {
			sessions.delete(token);
		},
	};
}

export const pixivSessions = createPixivSessions();

export function pixivBearerToken(header?: string | null) {
	if (!header) return undefined;
	const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header)?.[1];
	if (!token) throw loginRequired();
	return token;
}
