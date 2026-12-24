import { type } from "arktype";
import {
	createPixivService,
	readPixivWebAccount,
} from "@solid-imager/pixiv-client";
import {
	pixivBrowserFailureSchema,
	type PixivBrowserFailure,
	type PixivBrowserOperation,
} from "@solid-imager/core/external-viewer";
import {
	PIXIV_BROWSER_PAGE,
	PIXIV_BROWSER_PORT,
	PIXIV_ORIGIN,
	pixivBrowserMessageSchema,
	type PixivBrowserMessage,
} from "../pixiv-browser-messages";

function errorCode(error: unknown): PixivBrowserFailure {
	const code = pixivBrowserFailureSchema(
		typeof error === "object" && error !== null && "code" in error
			? error.code
			: undefined,
	);
	return code instanceof type.errors ? "BAD_GATEWAY" : code;
}

function runOperation(
	request: PixivBrowserOperation,
	service: ReturnType<typeof createPixivService>,
	account: { userId: string; csrfToken?: string },
) {
	if (request.operation === "account") return account.userId;
	const { input, operation } = request;
	switch (operation) {
		case "artwork":
			return service.getPost(input.id);
		case "related":
			return service.related(input.id, input.ids);
		case "search":
			return service.search(input.word, input.page, input.feed);
		case "userWorks":
			return service.userWorks(input.userId, input.page);
		case "bookmarks":
			return service.bookmarks(account.userId, input);
		case "bookmarkTags":
			return service.bookmarkTags(account.userId, input.visibility);
		case "bookmarkState":
			return service.bookmarkState(input.id);
		case "setBookmark":
			return service.setBookmark(account.userId, input, async () => {
				if (!account.csrfToken) throw new Error();
				return account.csrfToken;
			});
	}
}

function bindPort(
	port: chrome.runtime.Port,
	signal: AbortSignal,
	disconnect: () => void,
) {
	let userId: string | undefined;
	let verificationAttempted = false;
	let busy = false;
	let blocked: PixivBrowserFailure | undefined;
	const sameOriginFetch = async (input: string | URL, init: RequestInit) => {
		const url = new URL(input);
		if (
			blocked ||
			url.origin !== PIXIV_ORIGIN ||
			location.origin !== url.origin
		)
			throw new Error();
		const response = await fetch(url, {
			...init,
			redirect: "manual",
			credentials: "same-origin",
			mode: "same-origin",
			cache: "no-store",
			signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal,
		});
		if (response.type === "opaqueredirect" || response.status === 401)
			blocked = "UNAUTHORIZED";
		else if (response.status === 403) blocked = "BLOCKED";
		else if (response.status === 429) blocked = "TOO_MANY_REQUESTS";
		return response;
	};
	const service = createPixivService(sameOriginFetch, { browser: true });
	const readAccount = () =>
		readPixivWebAccount(sameOriginFetch, "pixiv connection failed");
	port.onMessage.addListener((value: unknown) => {
		const message = pixivBrowserMessageSchema(value);
		if (message instanceof type.errors || busy) {
			disconnect();
			return;
		}
		busy = true;
		void answer(message)
			.then((reply) => {
				busy = false;
				if (!signal.aborted) port.postMessage(reply);
			})
			.catch(disconnect);
	});
	async function answer(message: PixivBrowserMessage) {
		if (message.type === "verify") {
			if (verificationAttempted) return { ok: false, code: "UNAUTHORIZED" };
			verificationAttempted = true;
			try {
				userId = (await readAccount()).userId;
				return { ok: true, userId };
			} catch (error) {
				return { ok: false, code: blocked ?? errorCode(error) };
			}
		}
		const { id, request } = message.task;
		if (!userId || blocked)
			return { id, result: { ok: false, code: blocked ?? "UNAUTHORIZED" } };
		try {
			const account = await readAccount();
			if (account.userId !== userId) {
				blocked = "UNAUTHORIZED";
				return { id, result: { ok: false, code: blocked } };
			}
			const data = await runOperation(request, service, account);
			if (blocked) return { id, result: { ok: false, code: blocked } };
			return { id, result: { ok: true, data } };
		} catch (error) {
			return { id, result: { ok: false, code: blocked ?? errorCode(error) } };
		}
	}
}

// The script can be injected again when the user reconnects in this document.
function listen() {
	let current: chrome.runtime.Port | undefined;
	chrome.runtime.onConnect.addListener((port) => {
		const sender = port.sender?.url?.split("#", 1)[0];
		if (
			port.name !== PIXIV_BROWSER_PORT ||
			port.sender?.id !== chrome.runtime.id ||
			sender !== chrome.runtime.getURL(PIXIV_BROWSER_PAGE)
		)
			return;
		if (current) {
			port.disconnect();
			return;
		}
		current = port;
		const controller = new AbortController();
		const stop = () => {
			controller.abort();
			if (current === port) current = undefined;
		};
		port.onDisconnect.addListener(stop);
		bindPort(port, controller.signal, () => {
			stop();
			port.disconnect();
		});
	});
}

const eventKey = Symbol.for("xtracter.pixivBrowserReceiver");
if (
	location.origin === PIXIV_ORIGIN &&
	Reflect.get(globalThis, eventKey) !== chrome.runtime.onConnect
) {
	Reflect.set(globalThis, eventKey, chrome.runtime.onConnect);
	listen();
}
