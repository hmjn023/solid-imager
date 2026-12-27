import { Electroview } from "electrobun/view";
import type { DesktopTransport } from "@solid-imager/core/contract";
import { isJsonPath } from "./ipc";

const rpc = Electroview.defineRPC({
	maxRequestTime: 60000,
	handlers: { messages: {} },
});
new Electroview({ rpc });
const { request, send } = rpc.proxy;

function createTransport(token: string): DesktopTransport {
	return {
		invoke(action, input) {
			return request.invoke(
				{ token, action, input },
				action === "folder" ? { maxRequestTime: Infinity } : undefined,
			);
		},
		async fetch(url, init = {}) {
			const target = new URL(url, location.origin);
			if (target.origin !== location.origin)
				throw new Error("Unexpected desktop API origin");
			const headers = new Headers(init.headers);
			const contentType = headers.get("content-type") ?? undefined;
			const { body, signal } = init;
			// Never retry a mutation over HTTP after it has been handed to RPC.
			if (
				!isJsonPath(target.pathname) ||
				(body != null && typeof body !== "string") ||
				(contentType && contentType.split(";")[0] !== "application/json") ||
				headers.has("authorization") ||
				headers.has("range") ||
				headers.get("accept")?.includes("text/event-stream")
			) {
				return fetch(url, init);
			}
			signal?.throwIfAborted();
			const id = crypto.randomUUID();
			const abort = () => send.cancel({ token, id });
			signal?.addEventListener("abort", abort, { once: true });
			try {
				const {
					status,
					headers,
					body: responseBody,
				} = await request.api({
					token,
					id,
					path: target.pathname + target.search,
					method: init.method ?? "GET",
					contentType,
					body: body ?? undefined,
				});
				signal?.throwIfAborted();
				return new Response(responseBody, { status, headers });
			} finally {
				signal?.removeEventListener("abort", abort);
			}
		},
	};
}
const token = document.documentElement.dataset.desktopToken;
delete document.documentElement.dataset.desktopToken;
if (!token) throw new Error("Missing desktop document token");
Object.defineProperty(window, "solidImagerDesktop", {
	value: createTransport(token),
});
