import { randomBytes } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { pixivUserIdSchema } from "@solid-imager/core/external-viewer";
import { readPixivWebAccount } from "@solid-imager/pixiv-client";
import {
	PixivBrowserConnection,
	pixivBrowserOffline,
} from "./pixiv-browser-connection";

const loginRequired = () =>
	new ORPCError("UNAUTHORIZED", {
		message: "pixiv のログインが切れました。接続コードを取得し直してください。",
	});

type FetchAccount = (url: string, init: RequestInit) => Promise<Response>;

async function readPixivAccount(sessionId: string, fetchAccount: FetchAccount) {
	try {
		return await readPixivWebAccount((url, init) => {
			const headers = new Headers(init.headers);
			headers.set("Referer", "https://www.pixiv.net/");
			headers.set("Cookie", "PHPSESSID=" + sessionId);
			headers.set("Cache-Control", "no-cache");
			return fetchAccount(url, { ...init, headers });
		}, "Solid Imager サーバーから pixiv にログイン状態を問い合わせられませんでした。");
	} catch (error) {
		if (error instanceof ORPCError && error.code === "UNAUTHORIZED")
			throw loginRequired();
		throw error;
	}
}

export async function verifyPixivAccount(
	sessionId: string,
	fetchAccount: FetchAccount = fetch,
) {
	return (await readPixivAccount(sessionId, fetchAccount)).userId;
}

export async function readPixivBookmarkToken(
	sessionId: string,
	expectedUserId: string,
	fetchAccount: FetchAccount = fetch,
) {
	const { userId, csrfToken } = await readPixivAccount(sessionId, fetchAccount);
	if (userId !== expectedUserId) throw loginRequired();
	if (!csrfToken)
		throw new ORPCError("BAD_GATEWAY", {
			message: "pixiv のブックマーク操作に必要な情報を取得できませんでした。",
		});
	return csrfToken;
}

type Entry = { userId: string; expiresAt: number } & (
	| { sessionId: string; browser?: never }
	| { sessionId?: never; browser: PixivBrowserConnection }
);

const MAX_ENTRIES = 256;
const MAX_ENTRIES_PER_ACCOUNT = 8;
const CODE_TTL_MS = 300_000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function createPixivSessions(
	verify = verifyPixivAccount,
	now = Date.now,
) {
	const codes = new Map<string, Entry>();
	const sessions = new Map<string, Entry>();
	const browsers = new Map<string, PixivBrowserConnection>();
	const read = (map: Map<string, Entry>, key: string) => {
		const entry = map.get(key);
		if (
			entry &&
			entry.expiresAt > now() &&
			(entry.browser?.available() ?? true)
		)
			return entry;
		entry?.browser?.close();
		map.delete(key);
	};
	const pruneBrowsers = () => {
		for (const [key, browser] of browsers)
			if (!browser.available()) browsers.delete(key);
	};
	// Discard expired credentials even when no client makes another request.
	let sweep: ReturnType<typeof setInterval> | undefined;
	const insert = (map: Map<string, Entry>, key: string, entry: Entry) => {
		let transportEntries = 0;
		let accountEntries = 0;
		for (const existingKey of map.keys()) {
			const existing = read(map, existingKey);
			if (!existing || Boolean(existing.browser) !== Boolean(entry.browser))
				continue;
			transportEntries++;
			// Browser-reported IDs are scoped to that connection. Only charge
			// the quota of a Pixiv account when the server verified its session.
			if (!entry.browser && existing.userId === entry.userId) accountEntries++;
		}
		if (accountEntries >= MAX_ENTRIES_PER_ACCOUNT)
			throw new ORPCError("TOO_MANY_REQUESTS", {
				message:
					map === codes
						? "このアカウントの未使用の接続コードが上限に達しました。発行済みのコードを使うか、期限切れを待ってください。"
						: "このアカウントの接続数が上限に達しました。使用していない Viewer からログアウトしてください。",
			});
		if (transportEntries >= MAX_ENTRIES)
			throw new ORPCError("TOO_MANY_REQUESTS", {
				message: "接続数の上限に達しました。",
			});
		map.set(key, entry);
		sweep ??= setInterval(() => {
			for (const entries of [codes, sessions])
				for (const k of entries.keys()) read(entries, k);
			pruneBrowsers();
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
	const issueCode = (entry: Entry) => {
		const code = randomBytes(16).toString("base64url");
		insert(codes, code, entry);
		return { code };
	};
	return {
		clear() {
			clearInterval(sweep);
			sweep = undefined;
			for (const browser of browsers.values()) browser.close();
			browsers.clear();
			codes.clear();
			sessions.clear();
		},
		async issue(sessionId: string) {
			const userId = await verify(sessionId);
			return issueCode({ userId, sessionId, expiresAt: now() + CODE_TTL_MS });
		},
		issueBrowser(userId: string) {
			pruneBrowsers();
			const expiresAt = now() + CODE_TTL_MS;
			const browser = new PixivBrowserConnection(expiresAt, now);
			const code = issueCode({ userId, browser, expiresAt });
			const key = randomBytes(32).toString("base64url");
			browsers.set(key, browser);
			return { ...code, key };
		},
		browser(key: string) {
			const browser = browsers.get(key);
			if (!browser) throw pixivBrowserOffline();
			return browser;
		},
		closeBrowser(key: string) {
			browsers.get(key)?.close();
			browsers.delete(key);
		},
		login(code: string) {
			const entry = read(codes, code);
			if (!entry)
				throw new ORPCError("BAD_REQUEST", {
					message: "接続コードが無効か、有効期限が切れています。",
				});
			const token = randomBytes(32).toString("base64url"),
				expiresAt = now() + SESSION_TTL_MS;
			insert(sessions, token, { ...entry, expiresAt });
			codes.delete(code);
			entry.browser?.connect(expiresAt);
			return {
				token,
				expiresAt,
				userId: entry.userId,
				...(entry.browser ? { connection: "browser" as const } : {}),
			};
		},
		async check(token: string, signal?: AbortSignal) {
			const entry = get(token);
			if (entry.browser) {
				const userId = await entry.browser.call(
					{ operation: "account" },
					pixivUserIdSchema,
					signal,
				);
				if (userId !== entry.userId) {
					entry.browser.close();
					sessions.delete(token);
					throw loginRequired();
				}
				return { userId: get(token).userId };
			}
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
		account: (token: string) => get(token),
		logout: (token: string) => {
			sessions.get(token)?.browser?.close();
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
