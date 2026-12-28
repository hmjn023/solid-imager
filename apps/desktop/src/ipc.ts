import { isRecord } from "@solid-imager/core/utils";
import { API_PREFIX } from "@solid-imager/core/http";

export const DESKTOP_PORT = 43182;
export interface ApiCall {
	token: string;
	id: string;
	path: string;
	method: string;
	body?: string;
	contentType?: string;
}
interface ApiResult {
	status: number;
	headers: Record<string, string>;
	body: string | null;
}
export interface DesktopRpc {
	requests: {
		invoke(command: {
			token: string;
			action: string;
			input: object;
		}): Promise<unknown>;
		api(call: ApiCall): Promise<ApiResult>;
	};
	messages: { cancel(command: { token: string; id: string }): void };
}

// Keep binary and long-lived responses on the streaming HTTP transport.
export function isJsonPath(path: string) {
	return (
		path.startsWith(API_PREFIX + "/") &&
		!/(?:\/(?:events|artifact|content|thumbnail)|\/utils\/fetch-url|\/viewer\/pixiv\/(?:image|animations\/[^/]+))\/?$/.test(
			path,
		)
	);
}

export function createIpcHandlers(
	origin: string,
	dispatch: (request: Request) => Promise<Response>,
	invoke: (action: string, input: Record<string, unknown>) => Promise<unknown>,
) {
	let token: string | undefined;
	const pending = new Map<string, AbortController>();
	function reset() {
		token = undefined;
		for (const controller of pending.values()) controller.abort();
		pending.clear();
	}
	function beginDocument() {
		reset();
		token = crypto.randomUUID();
		return token;
	}
	function authorize(command: unknown) {
		if (!token || !isRecord(command) || command.token !== token)
			throw new Error("Invalid desktop document");
	}
	const handlers: DesktopRpc = {
		requests: {
			async invoke(command) {
				authorize(command);
				if (typeof command.action !== "string" || !isRecord(command.input))
					throw new Error("Invalid native request");
				return invoke(command.action, command.input);
			},
			async api(call) {
				authorize(call);
				const { id, method, path, body, contentType } = call;
				if (
					typeof id !== "string" ||
					!id ||
					pending.has(id) ||
					typeof path !== "string" ||
					!path.startsWith("/api/") ||
					!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method) ||
					(body !== undefined && typeof body !== "string") ||
					(contentType !== undefined &&
						(typeof contentType !== "string" ||
							contentType.split(";")[0] !== "application/json"))
				)
					throw new Error("Invalid API request");
				const url = new URL(path, origin);
				if (url.origin !== origin || !isJsonPath(url.pathname))
					throw new Error("Invalid API path");
				const controller = new AbortController();
				pending.set(id, controller);
				try {
					const headers = new Headers({ accept: "application/json" });
					if (contentType) headers.set("content-type", contentType);
					const result = await dispatch(
						new Request(url, {
							method,
							body,
							headers,
							signal: controller.signal,
						}),
					);
					const output: Record<string, string> = {};
					for (const key of [
						"content-type",
						"retry-after",
						"www-authenticate",
					]) {
						const value = result.headers.get(key);
						if (value) output[key] = value;
					}
					const text = result.body === null ? null : await result.text();
					controller.signal.throwIfAborted();
					return { status: result.status, headers: output, body: text };
				} finally {
					if (pending.get(id) === controller) pending.delete(id);
				}
			},
		},
		messages: {
			cancel(command) {
				if (token && isRecord(command) && command.token === token)
					pending.get(command.id)?.abort();
			},
		},
	};
	return { handlers, beginDocument, reset };
}
