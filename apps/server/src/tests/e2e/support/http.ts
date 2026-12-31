import type { FilePayload } from "@e2e-dev/core";
import type { WebRequest, WebRoute, WebResponse } from "@e2e-dev/web/engine";
export class Request {
	constructor(
		readonly raw: WebRequest,
		readonly kind = "fetch",
		private readonly owner?: object,
	) {}
	url() {
		return this.raw.url;
	}
	method() {
		return this.raw.method;
	}
	headers() {
		return this.raw.headers;
	}
	postData() {
		return this.raw.postData ?? null;
	}
	postDataBuffer() {
		return this.raw.postData ? Buffer.from(this.raw.postData) : null;
	}
	postDataJSON() {
		return JSON.parse(this.raw.postData ?? "null");
	}
	isNavigationRequest() {
		return this.kind === "Document";
	}
	resourceType() {
		return this.kind.toLowerCase();
	}
	frame() {
		return this.owner;
	}
	errorText?: string;
	failure() {
		return this.errorText ? { errorText: this.errorText } : null;
	}
	result?: Response;
	existingResponse() {
		return this.result;
	}
}
export class Response {
	constructor(
		private readonly source: {
			url: string;
			status: number;
			headers: Readonly<Record<string, string>>;
		},
		private readonly read: () => Promise<Uint8Array>,
		private readonly origin?: Request,
	) {}
	url() {
		return this.source.url;
	}
	status() {
		return this.source.status;
	}
	ok() {
		return this.status() >= 200 && this.status() < 300;
	}
	headers() {
		return Object.fromEntries(
			Object.entries(this.source.headers).map(([k, v]) => [k.toLowerCase(), v]),
		);
	}
	async body() {
		return Buffer.from(await this.read());
	}
	async text() {
		return (await this.body()).toString();
	}
	async json() {
		return JSON.parse(await this.text());
	}
	request() {
		if (!this.origin) throw Error("Not a browser request");
		return this.origin;
	}
	async finished() {
		await this.body();
		return null;
	}
}
export function browserResponse(response: WebResponse, request: Request) {
	return new Response(response, async () => response.body(), request);
}
export class Route {
	constructor(readonly raw: WebRoute & { resourceType?: string }) {}
	request() {
		return new Request(this.raw.request, this.raw.resourceType);
	}
	continue(options?: Parameters<WebRoute["continue"]>[0]) {
		return this.raw.continue(options);
	}
	abort(reason: "aborted" | "timedout" | "connectionrefused") {
		// The pinned Chromium patch forwards the specific CDP network failure.
		const codes = {
			aborted: "Aborted",
			timedout: "TimedOut",
			connectionrefused: "ConnectionRefused",
		};
		const route: WebRoute & { abort(code: string): Promise<void> } = this.raw;
		return route.abort(codes[reason]);
	}
	fallback() {
		return this.raw.fallback();
	}
	async fetch(overrides?: { url?: string; postData?: unknown }) {
		if (overrides) {
			const { url, method, headers, postData } = this.raw.request;
			const init = new Headers(headers);
			init.delete("content-length");
			init.delete("host");
			return new APIRequestContext(url).fetch(overrides.url ?? url, {
				method,
				headers: Object.fromEntries(init),
				data: overrides.postData ?? postData,
			});
		}
		return browserResponse(await this.raw.fetch(), this.request());
	}
	async fulfill(options: {
		response?: Response;
		body?: string | Uint8Array;
		json?: unknown;
		headers?: Record<string, string>;
		contentType?: string;
		status?: number;
		path?: string;
	}) {
		const { response, body, json, headers, contentType, status, path } =
			options;
		const data = {
			headers: headers ?? response?.headers(),
			status: status ?? response?.status(),
			contentType,
		};
		if (path) return this.raw.fulfill({ ...data, path });
		if (json !== undefined)
			return this.raw.fulfill({
				...data,
				json: JSON.parse(JSON.stringify(json)),
			});
		const bytes = body ?? (await response?.body());
		return this.raw.fulfill(
			bytes === undefined ? data : { ...data, body: bytes },
		);
	}
}
type Options = {
	headers?: Record<string, string>;
	method?: string;
	timeout?: number;
	data?: unknown;
	multipart?: FormData | Record<string, string | FilePayload>;
};
export class APIRequestContext {
	constructor(private readonly base: string) {}
	async fetch(
		path: string,
		{ method, timeout, headers, data, multipart }: Options = {},
	) {
		const init = new Headers(headers);
		let body: BodyInit | undefined;
		if (multipart instanceof FormData) body = multipart;
		else if (multipart) {
			body = new FormData();
			for (const [key, value] of Object.entries(multipart)) {
				if (typeof value === "string") body.append(key, value);
				else
					body.append(
						key,
						new Blob([new Uint8Array(value.buffer)], { type: value.mimeType }),
						value.name,
					);
			}
		} else if (data !== undefined) {
			if (typeof data === "string") body = data;
			else {
				body = JSON.stringify(data);
				if (!init.has("content-type"))
					init.set("content-type", "application/json");
			}
		}
		const r = await fetch(new URL(path, this.base), {
			method,
			body,
			headers: init,
			signal: AbortSignal.timeout(timeout ?? 30000),
		});
		const bytes = new Uint8Array(await r.arrayBuffer());
		return new Response(
			{ status: r.status, url: r.url, headers: Object.fromEntries(r.headers) },
			async () => bytes,
		);
	}
	get(url: string, options?: Options) {
		return this.fetch(url, options);
	}
	head(url: string, options?: Options) {
		return this.fetch(url, { ...options, method: "HEAD" });
	}
	post(url: string, options?: Options) {
		return this.fetch(url, { ...options, method: "POST" });
	}
	delete(url: string, options?: Options) {
		return this.fetch(url, { ...options, method: "DELETE" });
	}
}
