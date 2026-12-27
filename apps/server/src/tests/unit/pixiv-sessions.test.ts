import { type } from "arktype";
import { describe, expect, it, vi } from "vitest";
import { call, ORPCError } from "@orpc/server";
import {
	pixivCodeSchema,
	canTransferPixivSession,
	pixivWebSessionSchema,
} from "@solid-imager/core/external-viewer";
import {
	createPixivSessions,
	readPixivBookmarkToken,
	verifyPixivAccount,
} from "@solid-imager/backend/services/pixiv-sessions";
import { viewerRouter } from "@solid-imager/backend/api/routers/viewer-router";
import { servePixivAnimation } from "@solid-imager/backend/services/pixiv-animation";

function accountResponse(userId: string | number | null, token?: string) {
	return Response.json({
		userData: userId === null ? null : { id: userId },
		token,
	});
}

describe("pixiv account connection", () => {
	it("binds verified pixiv sessions to separate, single-use codes and revocable viewer tokens", async () => {
		let now = 0;
		const store = createPixivSessions(
			async (value) => (value === "session-A" ? "42" : "93"),
			() => now,
		);
		const code = await store.issue("session-A");
		expect(pixivCodeSchema.assert(code)).toEqual(code);
		const a = store.login(code.code);
		expect(a.userId).toBe("42");
		expect(() => store.login(code.code)).toThrow();
		const b = store.login((await store.issue("session-B")).code);
		expect(store.account(a.token).sessionId).toBe("session-A");
		expect(store.account(b.token).sessionId).toBe("session-B");
		expect(await store.check(a.token)).toEqual({ userId: "42" });
		store.logout(a.token);
		expect(() => store.account(a.token)).toThrow();
		expect(store.account(b.token).sessionId).toBe("session-B");
		const expiredCode = await store.issue("session-A");
		now += 300_000;
		expect(() => store.login(expiredCode.code)).toThrow();
		now = b.expiresAt;
		expect(() => store.account(b.token)).toThrow();
	});

	it("revokes an upstream-rejected session but preserves it across temporary network errors", async () => {
		const verify = vi.fn(async () => "123");
		const store = createPixivSessions(verify);
		const session = store.login((await store.issue("cookie")).code);
		verify.mockRejectedValueOnce(new Error("timeout"));
		await expect(store.check(session.token)).rejects.toThrow("timeout");
		expect(store.account(session.token).sessionId).toBe("cookie");
		verify.mockRejectedValueOnce(new ORPCError("UNAUTHORIZED"));
		await expect(store.check(session.token)).rejects.toThrow();
		expect(() => store.account(session.token)).toThrow();
	});

	it("admits concurrent codes per verified account and releases the slots when they expire", async () => {
		let now = 0;
		const store = createPixivSessions(
			async (cookie) => (cookie === "other-cookie" ? "93" : "42"),
			() => now,
		);
		const issued = await Promise.allSettled(
			Array.from({ length: 9 }, (_, i) => store.issue(`cookie-${i}`)),
		);
		expect(
			issued.filter((result) => result.status === "fulfilled"),
		).toHaveLength(8);
		expect(
			issued.filter((result) => result.status === "rejected"),
		).toMatchObject([{ reason: { code: "TOO_MANY_REQUESTS" } }]);
		const other = store.login((await store.issue("other-cookie")).code);
		expect(other.userId).toBe("93");
		now += 300_000;
		expect(store.login((await store.issue("fresh-cookie")).code).userId).toBe(
			"42",
		);
	});

	it("keeps other accounts available and preserves a login code until a viewer slot opens", async () => {
		const store = createPixivSessions(async (cookie) =>
			cookie === "other-cookie" ? "93" : "42",
		);
		const sessions = await Promise.all(
			Array.from({ length: 8 }, async (_, i) =>
				store.login((await store.issue(`cookie-${i}`)).code),
			),
		);
		const waiting = await store.issue("waiting-cookie");
		expect(() => store.login(waiting.code)).toThrow(
			expect.objectContaining({ code: "TOO_MANY_REQUESTS" }),
		);
		const other = store.login((await store.issue("other-cookie")).code);
		expect(store.account(other.token).sessionId).toBe("other-cookie");
		store.logout(sessions[0].token);
		const connected = store.login(waiting.code);
		expect(store.account(connected.token).sessionId).toBe("waiting-cookie");
		expect(() => store.login(waiting.code)).toThrow(
			expect.objectContaining({ code: "BAD_REQUEST" }),
		);
	});

	it("rejects a guest account response even when Pixiv supplies a CSRF token", async () => {
		const fetchAccount = vi.fn(async () =>
			accountResponse(null, "guest-token"),
		);
		await expect(
			verifyPixivAccount("123_fake", fetchAccount),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(fetchAccount).toHaveBeenCalledTimes(1);
	});

	it("reports malformed responses and connection failures separately", async () => {
		await expect(
			verifyPixivAccount("cookie", async () => new Response("maintenance")),
		).rejects.toMatchObject({
			code: "BAD_GATEWAY",
			message: expect.stringContaining("ユーザー ID"),
		});
		await expect(
			verifyPixivAccount("cookie", async () => {
				throw new Error("fetch failed");
			}),
		).rejects.toMatchObject({
			code: "BAD_GATEWAY",
			message: expect.stringContaining("Solid Imager サーバーから"),
		});
	});

	it.each([
		[403, "BAD_GATEWAY"],
		[429, "TOO_MANY_REQUESTS"],
	])(
		"stops after one request when Pixiv returns HTTP %i",
		async (status, code) => {
			const fetchAccount = vi.fn(
				async () => new Response("Blocked", { status }),
			);
			await expect(
				verifyPixivAccount("cookie", fetchAccount),
			).rejects.toMatchObject({
				code,
				message: expect.stringContaining(`HTTP ${status}`),
			});
			expect(fetchAccount).toHaveBeenCalledTimes(1);
		},
	);

	it("reads the account and bookmark token from Pixiv's self endpoint", async () => {
		const sessionId = "123_fixture";
		const fetchAccount = vi.fn(async (url: string, init: RequestInit) => {
			const headers = new Headers(init.headers);
			expect(headers.get("Cookie")).toBe("PHPSESSID=" + sessionId);
			expect(headers.get("Accept")).toBe("application/json");
			expect(init.redirect).toBe("manual");
			expect(init.method ?? "GET").toBe("GET");
			expect(url).toBe("https://www.pixiv.net/ajax/user/self");
			return accountResponse(42, "bookmark-fixture");
		});
		await expect(verifyPixivAccount(sessionId, fetchAccount)).resolves.toBe(
			"42",
		);
		expect(fetchAccount).toHaveBeenCalledTimes(1);
		await expect(
			readPixivBookmarkToken(sessionId, "42", fetchAccount),
		).resolves.toBe("bookmark-fixture");
		expect(fetchAccount).toHaveBeenCalledTimes(2);
	});

	it("requires evidence of login and never uses the ID in the session cookie", async () => {
		await expect(
			verifyPixivAccount("123_fixture", async () =>
				Response.json({ userId: "123" }),
			),
		).rejects.toMatchObject({ code: "BAD_GATEWAY" });
		await expect(
			verifyPixivAccount("123_fixture", async () => accountResponse("0")),
		).rejects.toMatchObject({ code: "BAD_GATEWAY" });
	});

	it("recognizes a login redirect without following redirects with the cookie", async () => {
		for (const [location, code] of [
			["https://accounts.pixiv.net/login", "UNAUTHORIZED"],
			["https://www.pixiv.net/en/", "BAD_GATEWAY"],
			["https://elsewhere.example/", "BAD_GATEWAY"],
		]) {
			const redirect = vi.fn(async () => Response.redirect(location));
			await expect(
				verifyPixivAccount("fixture", redirect),
			).rejects.toMatchObject({ code });
			expect(redirect).toHaveBeenCalledTimes(1);
		}
	});

	it("carries credentials through the real viewer router only for the connected viewer", async () => {
		const remote = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (url, init) => {
				const upstream = new URL(url instanceof Request ? url.url : url);
				expect(upstream.origin).toBe("https://www.pixiv.net");
				const header = new Headers(init?.headers).get("cookie");
				if (upstream.pathname === "/ajax/user/self") {
					expect(init?.redirect).toBe("manual");
					expect(header).toBe("PHPSESSID=123_fixture%3Avalue");
					return accountResponse("123");
				}
				expect(upstream.pathname).toBe("/ranking.php");
				expect(init?.redirect).toBe("error");
				return Response.json({
					contents: [
						{
							illust_id: 1,
							title: header ? "account" : "guest",
							user_name: "artist",
							url: "",
							illust_page_count: 1,
						},
					],
					next: false,
				});
			});
		try {
			const code = await call(viewerRouter.issuePixivCode, {
				sessionId: "123_fixture%3Avalue",
			});
			const session = await call(viewerRouter.loginPixiv, code);
			const context = { pixivAuthorization: "Bearer " + session.token };
			const input = { provider: "pixiv" as const, tags: "", page: 1 };
			expect(
				(await call(viewerRouter.search, input, { context })).posts[0],
			).toMatchObject({ title: "account" });
			expect((await call(viewerRouter.search, input)).posts[0]).toMatchObject({
				title: "guest",
			});
			expect(
				await call(viewerRouter.checkPixivSession, undefined, { context }),
			).toEqual({ userId: "123" });
			await call(viewerRouter.logoutPixiv, undefined, { context });
			await expect(
				call(viewerRouter.search, input, { context }),
			).rejects.toMatchObject({ code: "UNAUTHORIZED" });
			expect(
				(await servePixivAnimation(1, context.pixivAuthorization)).status,
			).toBe(401);
		} finally {
			remote.mockRestore();
		}
	});

	it("limits account transfer to trusted transports and a single cookie value", () => {
		for (const url of [
			"https://imager.example",
			"http://localhost:3000",
			"http://127.0.0.1:3000",
			"http://[::1]:3000",
		])
			expect(canTransferPixivSession(new URL(url))).toBe(true);
		for (const url of [
			"http://imager.example",
			"http://localhost.example",
			"https://user:pw@imager.example",
		])
			expect(canTransferPixivSession(new URL(url))).toBe(false);
		for (const cookie of ["", "123; another=value", "123\r\nother"])
			expect(pixivWebSessionSchema(cookie) instanceof type.errors).toBe(true);
	});

	it("uses the connected account to add and remove bookmarks without exposing credentials or overwriting an existing bookmark", async () => {
		const cookie = "123_fixture";
		const csrfToken = "fixture-csrf-token";
		const bookmarkId = "9007199254740999";
		let accountId = "123";
		let bookmarked: { id: string; private: boolean } | null = null;
		const writes: string[] = [];
		const remote = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (url, init) => {
				const target = new URL(url instanceof Request ? url.url : url);
				const headers = new Headers(init?.headers);
				expect(target.origin).toBe("https://www.pixiv.net");
				expect(headers.get("cookie")).toBe("PHPSESSID=" + cookie);
				if (target.pathname === "/ajax/user/self")
					return accountResponse(accountId, csrfToken);
				expect(init?.redirect).toBe("error");
				if (target.pathname === "/ajax/illust/456/bookmarkData")
					return Response.json({
						error: false,
						body: {
							illustId: "456",
							isBookmarkable: true,
							bookmarkData: bookmarked,
						},
					});
				expect(init?.method).toBe("POST");
				expect(headers.get("x-csrf-token")).toBe(csrfToken);
				if (
					typeof init?.body !== "string" &&
					!(init?.body instanceof URLSearchParams)
				)
					throw new Error("Expected a string or URLSearchParams request body");
				const body = init.body.toString();
				writes.push(target.pathname);
				if (target.pathname.endsWith("/add")) {
					expect(JSON.parse(body)).toEqual({
						illust_id: 456,
						restrict: 1,
						comment: "",
						tags: [],
					});
					bookmarked = { id: bookmarkId, private: true };
				} else {
					expect(body).toBe("bookmark_id=" + bookmarkId);
					bookmarked = null;
				}
				return Response.json({ error: false, body: {} });
			});
		const input = { id: 456, visibility: "private" as const };
		try {
			await expect(
				call(viewerRouter.setPixivBookmark, input),
			).rejects.toMatchObject({ code: "UNAUTHORIZED" });
			expect(remote).not.toHaveBeenCalled();
			const code = await call(viewerRouter.issuePixivCode, {
				sessionId: cookie,
			});
			const session = await call(viewerRouter.loginPixiv, code);
			const options = {
				context: { pixivAuthorization: "Bearer " + session.token },
			};
			await expect(
				call(viewerRouter.pixivBookmarkState, { id: 456 }, options),
			).resolves.toEqual({ visibility: null, canAdd: true });
			await expect(
				call(viewerRouter.setPixivBookmark, input, options),
			).resolves.toEqual({ visibility: "private", canAdd: true });
			await expect(
				call(
					viewerRouter.setPixivBookmark,
					{ ...input, visibility: "public" },
					options,
				),
			).resolves.toEqual({ visibility: "private", canAdd: true });
			await expect(
				call(
					viewerRouter.setPixivBookmark,
					{ ...input, visibility: null },
					options,
				),
			).resolves.toEqual({ visibility: null, canAdd: true });
			await expect(
				call(
					viewerRouter.setPixivBookmark,
					{ ...input, visibility: null },
					options,
				),
			).resolves.toEqual({ visibility: null, canAdd: true });
			accountId = "124";
			await expect(
				call(viewerRouter.setPixivBookmark, input, options),
			).rejects.toMatchObject({ code: "UNAUTHORIZED" });
			expect(writes).toEqual([
				"/ajax/illusts/bookmarks/add",
				"/ajax/illusts/bookmarks/delete",
			]);
			await call(viewerRouter.logoutPixiv, undefined, options);
		} finally {
			remote.mockRestore();
		}
	});
});
