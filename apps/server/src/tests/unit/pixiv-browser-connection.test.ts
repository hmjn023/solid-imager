import { randomUUID } from "node:crypto";
import { call } from "@orpc/server";
import { describe, expect, it, vi } from "vitest";
import { viewerRouter } from "~/infrastructure/api/routers/viewer-router";
import { createPixivSessions } from "~/infrastructure/services/pixiv-sessions";

const options = (token: string) => ({
	context: { pixivAuthorization: "Bearer " + token },
});

describe("Chrome pixiv viewer connection", () => {
	it("redeems a code, delegates Viewer operations to Chrome, and stops on a challenge", async () => {
		const remote = vi
			.spyOn(globalThis, "fetch")
			.mockRejectedValue(new Error("Server fetch must not run"));
		const { code, key } = await call(viewerRouter.issuePixivBrowserCode, {
			userId: "42",
		});
		const viewer = await call(viewerRouter.loginPixiv, { code });
		const viewerOptions = options(viewer.token);
		const browserOptions = options(key);
		try {
			expect(viewer).toMatchObject({ userId: "42", connection: "browser" });
			await expect(
				call(viewerRouter.loginPixiv, { code }),
			).rejects.toMatchObject({ code: "BAD_REQUEST" });
			await expect(
				call(viewerRouter.pollPixivBrowser, {}, viewerOptions),
			).rejects.toMatchObject({ code: "UNAUTHORIZED" });
			await expect(
				call(viewerRouter.checkPixivSession, undefined, browserOptions),
			).rejects.toMatchObject({ code: "UNAUTHORIZED" });
			await expect(
				call(viewerRouter.checkPixivSession, undefined, viewerOptions),
			).resolves.toEqual({ userId: "42" });
			const search = call(
				viewerRouter.search,
				{ provider: "pixiv", tags: "", page: 1, pixivFeed: "follow" },
				viewerOptions,
			);
			const { task } = await call(
				viewerRouter.pollPixivBrowser,
				{},
				browserOptions,
			);
			expect(task?.request).toEqual({
				operation: "search",
				input: { word: "", page: 1, feed: "follow" },
			});
			if (!task) throw new Error("Expected a feed task");
			const result = {
				ok: true as const,
				data: { posts: [], hasNextPage: false },
			};
			await expect(
				call(
					viewerRouter.pollPixivBrowser,
					{ result: { id: randomUUID(), result } },
					browserOptions,
				),
			).rejects.toMatchObject({ code: "CONFLICT" });

			const write = call(
				viewerRouter.setPixivBookmark,
				{ id: 123, visibility: "private" },
				viewerOptions,
			);
			const blocked = expect(write).rejects.toMatchObject({
				code: "BAD_GATEWAY",
			});
			const next = await call(
				viewerRouter.pollPixivBrowser,
				{ result: { id: task.id, result } },
				browserOptions,
			);
			await expect(search).resolves.toMatchObject({
				provider: "pixiv",
				posts: [],
			});
			expect(next.task?.request).toEqual({
				operation: "setBookmark",
				input: { id: 123, visibility: "private" },
			});
			if (!next.task) throw new Error("Expected a bookmark task");
			const pending = call(
				viewerRouter.pixivBookmarkTags,
				{ visibility: "private" },
				viewerOptions,
			);
			const rejected = expect(pending).rejects.toMatchObject({
				code: "UNAUTHORIZED",
			});
			await expect(
				call(
					viewerRouter.pollPixivBrowser,
					{
						result: {
							id: next.task.id,
							result: { ok: false, code: "BLOCKED" },
						},
					},
					browserOptions,
				),
			).resolves.toEqual({ state: "closed", task: null });
			await Promise.all([blocked, rejected]);
			await expect(
				call(viewerRouter.checkPixivSession, undefined, viewerOptions),
			).rejects.toMatchObject({ code: "UNAUTHORIZED" });
			expect(remote).not.toHaveBeenCalled();
		} finally {
			await call(viewerRouter.closePixivBrowser, undefined, browserOptions);
			remote.mockRestore();
		}
	});

	it("expires unclaimed codes and invalidates Viewer tokens when Chrome disappears", async () => {
		let now = 500;
		const verify = vi.fn(async () => "42");
		const store = createPixivSessions(verify, () => now);
		const expired = store.issueBrowser("42");
		now += 45_000;
		expect(() => store.login(expired.code)).toThrow();
		const { code, key } = store.issueBrowser("42");
		const { token } = store.login(code);
		await expect(store.check(token)).resolves.toEqual({ userId: "42" });
		now += 45_000;
		await expect(store.browser(key).poll()).resolves.toEqual({
			state: "closed",
			task: null,
		});
		await expect(store.check(token)).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
		expect(verify).not.toHaveBeenCalled();
	});
});
