import { createClient } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import {
	canTransferPixivSession,
	endsPixivBrowserConnection,
	pixivBrowserResultSchema,
	type PixivBrowserFailure,
	type PixivBrowserResult,
} from "@solid-imager/core/external-viewer";
import type * as ark from "@solid-imager/core/validation";
import { t } from "../i18n";
import {
	PIXIV_BROWSER_PORT,
	PIXIV_ORIGIN,
	pixivBrowserAccountSchema,
	type PixivBrowserMessage,
} from "../pixiv-browser-messages";

type BrowserState = { userId: string; code?: string };

function pixivError(code: PixivBrowserFailure) {
	if (code === "BLOCKED" || code === "TOO_MANY_REQUESTS")
		return new Error(t("pixivConnection.accessLimited"));
	if (code === "UNAUTHORIZED")
		return new Error(t("pixivConnection.logInToPixivInYourBrowser"));
	return new Error(t("pixivConnection.couldNotGenerateAConnectionCode"));
}

function exchange<T>(
	port: chrome.runtime.Port,
	message: PixivBrowserMessage,
	schema: ark.Schema<T, unknown>,
	signal: AbortSignal,
) {
	return new Promise<T>((resolve, reject) => {
		const wait = AbortSignal.any([signal, AbortSignal.timeout(32_000)]);
		const cleanup = () => {
			port.onMessage.removeListener(receive);
			wait.removeEventListener("abort", abort);
		};
		const abort = () => {
			cleanup();
			reject(wait.reason);
		};
		const receive = (value: unknown) => {
			cleanup();
			const result = schema.safeParse(value);
			if (result.success) resolve(result.data);
			else reject(new Error(t("pixivConnection.disconnected")));
		};
		wait.throwIfAborted();
		port.onMessage.addListener(receive);
		wait.addEventListener("abort", abort, { once: true });
		try {
			port.postMessage(message);
		} catch (error) {
			cleanup();
			reject(error);
		}
	});
}

export async function connectPixivBrowser(
	apiUrl: string,
	preferredTabId: number | undefined,
	signal: AbortSignal,
	update: (state: BrowserState) => void,
) {
	const server = URL.parse(apiUrl);
	if (!server || !canTransferPixivSession(server))
		throw new Error(t("pixivConnection.setYourDestinationToHTTPSOrLocalhost"));
	const tabs = await chrome.tabs.query({ url: PIXIV_ORIGIN + "/*" });
	const tab =
		tabs.find((candidate) => candidate.id === preferredTabId) ??
		tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
	const tabId = tab?.id;
	if (tabId === undefined)
		throw new Error(t("pixivConnection.openSignedInTab"));
	const store = (await chrome.cookies.getAllCookieStores()).find((item) =>
		item.tabIds.includes(tabId),
	);
	if (!store) throw new Error(t("pixivConnection.openSignedInTab"));
	signal.throwIfAborted();
	const [document] = await chrome.scripting.executeScript({
		target: { tabId, frameIds: [0] },
		files: ["pixiv-browser.js"],
		world: "ISOLATED",
	});
	signal.throwIfAborted();
	if (!document?.documentId)
		throw new Error(t("pixivConnection.openSignedInTab"));
	const controller = new AbortController();
	const active = AbortSignal.any([signal, controller.signal]);
	const port = chrome.tabs.connect(tabId, {
		name: PIXIV_BROWSER_PORT,
		documentId: document.documentId,
	});
	port.onDisconnect.addListener(() => {
		const disconnected = chrome.runtime.lastError;
		controller.abort(
			new Error(
				t(
					disconnected
						? "pixivConnection.openSignedInTab"
						: "pixivConnection.disconnected",
				),
			),
		);
	});
	// Observe the session cookie's lifecycle without accessing its value.
	const cookieChanged: Parameters<
		typeof chrome.cookies.onChanged.addListener
	>[0] = ({ cookie }) => {
		if (cookie.storeId !== store.id || cookie.name !== "PHPSESSID") return;
		if (
			!["pixiv.net", "www.pixiv.net", "accounts.pixiv.net"].includes(
				cookie.domain.replace(/^\./, ""),
			)
		)
			return;
		controller.abort(new Error(t("pixivConnection.disconnected")));
	};
	chrome.cookies.onChanged.addListener(cookieChanged);
	let key: string | undefined;
	const { viewer } = createClient(appContract, {
		url: server.href,
		timeoutMs: 12_000,
		fetch(url, init) {
			const headers = new Headers(init?.headers);
			if (key) headers.set("Authorization", "Bearer " + key);
			return fetch(url, {
				...init,
				headers,
				redirect: "error",
				cache: "no-store",
				credentials: "omit",
				keepalive: init?.method === "DELETE",
			});
		},
	});
	try {
		const account = await exchange(
			port,
			{ type: "verify" },
			pixivBrowserAccountSchema,
			active,
		);
		if (!account.ok) throw pixivError(account.code);
		// A canceled issue can only leave a short-lived unused code on the server.
		const credentials = await viewer.issuePixivBrowserCode(
			{ userId: account.userId },
			{ signal: active },
		);
		key = credentials.key;
		active.throwIfAborted();
		update({ code: credentials.code, userId: account.userId });
		let result: PixivBrowserResult | undefined;
		let connected = false;
		for (;;) {
			const reply = await viewer.pollPixivBrowser(
				{ result },
				{ signal: active },
			);
			if (
				result &&
				!result.result.ok &&
				endsPixivBrowserConnection(result.result.code)
			)
				throw pixivError(result.result.code);
			if (reply.state === "closed")
				throw new Error(t("pixivConnection.disconnected"));
			if (reply.state === "connected" && !connected) {
				connected = true;
				update({ userId: account.userId });
			}
			result = reply.task
				? await exchange(
						port,
						{ type: "run", task: reply.task },
						pixivBrowserResultSchema,
						active,
					)
				: undefined;
		}
	} catch (error) {
		if (active.aborted) throw active.reason;
		throw error;
	} finally {
		chrome.cookies.onChanged.removeListener(cookieChanged);
		port.disconnect();
		if (key) void viewer.closePixivBrowser().catch(() => {});
	}
}
