import { renderComponent } from "./render-component";
import { PixivAccountDialog } from "../external-viewer/pixiv-account";
import { createPixivSearchHistory } from "../external-viewer/viewer-search-history";
import { createRoot, flush } from "solid-js";
import { expect, it, vi } from "vitest";
import {
	createPixivAccount,
	type PixivClientFactory,
} from "../external-viewer/pixiv-account";

it("checks the real destination and keeps the same account across relay rotations only", async () => {
	const session = {
		token: "a".repeat(43),
		userId: "123",
		expiresAt: Date.now() + 360000,
	};
	const viewer = {
		loginPixiv: vi.fn(async () => session),
		issuePixivCode: vi.fn(),
		checkPixivSession: vi.fn(async () => ({ userId: "123" })),
	};
	const factory = (() => viewer) as unknown as PixivClientFactory;
	const open = (key: string, url: string | null, id = "fixture") => {
		const root = createRoot((dispose) => {
			const account = createPixivAccount(
				"http://127.0.0.1:4567/" + key,
				factory,
				fetch,
				{ id, url },
			);
			return {
				dispose,
				account,
				history: createPixivSearchHistory(account.historyScope),
			};
		});
		flush();
		return root;
	};
	const code = "x".repeat(22);
	const unsafe = open("relay", "http://192.0.2.10");
	try {
		for (const cookie of [true, false])
			await expect(unsafe.account.login(code, cookie)).rejects.toThrow();
		expect(viewer.loginPixiv).not.toHaveBeenCalled();
		expect(viewer.issuePixivCode).not.toHaveBeenCalled();
	} finally {
		unsafe.dispose();
	}
	for (const url of ["https://fixture.example", null]) {
		const first = open("first", url);
		await first.account.login(code, false);
		flush();
		const scope = first.account.scope();
		const entry = { tags: "fixture", literalPixivTag: false, choices: {} };
		first.history.record(entry);
		flush();
		first.dispose();
		const other = open("other", url, "other");
		expect(other.account.session()).toBeUndefined();
		expect(other.history.entries()).toEqual([]);
		other.dispose();
		const restored = open("second", url);
		try {
			expect(restored.account.session()).toEqual(session);
			expect(restored.account.scope()).toEqual(scope);
			expect(restored.history.entries()).toEqual([entry]);
		} finally {
			restored.history.clear();
			restored.dispose();
			sessionStorage.removeItem(
				"solid-imager:pixiv-session:" + restored.account.identity,
			);
		}
	}
});

it.each([null, "https://fixture.example"])(
	"only offers extension login for a server (%s)",
	async (url) => {
		const dispose = renderComponent(() => {
			const account = createPixivAccount(
				"http://127.0.0.1:4567/token",
				vi.fn(),
				fetch,
				{ id: "fixture", url },
			);
			return (
				<PixivAccountDialog
					account={account}
					open={true}
					onOpenChange={() => {}}
					onCloseAutoFocus={() => {}}
				/>
			);
		});
		try {
			await vi.waitFor(() =>
				expect(
					document.querySelector("#pixiv-code")?.getAttribute("data-method"),
				).toBe(url ? "extension" : "cookie"),
			);
			expect(
				Boolean(document.querySelector("[data-pixiv-switch-method]")),
			).toBe(Boolean(url));
		} finally {
			dispose();
		}
	},
);
