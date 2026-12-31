import { EventEmitter } from "node:events";
import { writeFile } from "node:fs/promises";
import { launch, type FilePayload } from "@e2e-dev/core";
import {
	surfaceOf,
	web,
	type WebContext,
	type WebScreen,
	type CdpSession,
	type WebRequest,
} from "@e2e-dev/web/engine";
import { DocumentSession, JSHandle, Queries, type Arg } from "./elements";
import {
	APIRequestContext,
	Request,
	Response,
	Route,
	browserResponse,
} from "./http";
import { waitUntil } from "./wait";
export { Locator, JSHandle } from "./elements";
export { APIRequestContext, Request, Response, Route } from "./http";
type Size = { width: number; height: number };
type Context = WebContext & { dispose(): Promise<void> };
type Pattern = string | RegExp | ((url: URL) => boolean);
type Handler = (route: Route) => Promise<void> | void;
type Events = {
	request: [Request];
	requestfailed: [Request];
	requestfinished: [Request];
	response: [Response];
	console: [{ type: () => string; text: () => string }];
	pageerror: [Error];
	framenavigated: [Page];
	load: [];
	close: [];
	page: [Page];
};
type Settings = {
	baseURL?: string;
	javaScriptEnabled?: boolean;
	viewport?: Size;
};
export class Browser {
	constructor(readonly base: string) {}
	async newContext(opts: Settings = {}) {
		const context = await launch(
			web({
				app: { url: opts.baseURL ?? this.base },
				viewport: opts.viewport ?? { width: 1440, height: 900 },
				reducedMotion: "reduce",
			}),
		);
		return new BrowserContext(context, {
			...opts,
			baseURL: opts.baseURL ?? this.base,
		});
	}
	async newPage(opts: Settings) {
		const context = await this.newContext(opts);
		return context.newPage(true);
	}
}
export class BrowserContext extends EventEmitter<Events> {
	readonly opened = new Set<Page>();
	constructor(
		readonly engine: Context,
		readonly settings: Settings = {},
	) {
		super();
	}
	async newPage(owns = false) {
		const screen = this.engine.screen;
		await screen.navigate("about:blank");
		const page = this.bind(screen, owns);
		if (this.settings.javaScriptEnabled === false)
			await page.doc.session.send("Emulation.setScriptExecutionDisabled", {
				value: true,
			});
		await page.observe();
		return page;
	}
	bind(screen: WebScreen, owns = false) {
		const session = surfaceOf(this.engine)?.page();
		if (!session) throw Error("Missing e2e Chromium session");
		const page = new Page(this, new DocumentSession(screen, session), owns);
		this.opened.add(page);
		this.emit("page", page);
		return page;
	}
	pages() {
		return Array.from(this.opened);
	}
	async waitForEvent(event: "page", options?: { timeout?: number }) {
		const screen = await waitUntil(
			async () => {
				const screens = await this.engine.screens();
				return screens.length > this.opened.size ? screens.at(-1) : undefined;
			},
			options?.timeout ?? 15000,
			"No new tab",
		);
		await screen.activate();
		const page = this.bind(screen);
		await page.observe();
		return page;
	}
	async close() {
		await this.engine.dispose();
	}
	async newCDPSession(page: Page) {
		return page.doc.session;
	}
	async grantPermissions(permissions: string[], opts?: { origin?: string }) {
		const surface = surfaceOf(this.engine);
		if (!surface) throw Error("Missing browser");
		for (const name of permissions)
			await surface.browser().send("Browser.setPermission", {
				permission: { name },
				setting: "granted",
				origin: opts?.origin ?? this.engine.app.baseUrl,
				browserContextId: surface.contextId(),
			});
	}
	async setOffline(value: boolean) {
		await this.engine.setNetwork(value ? "offline" : "online");
	}
	addCookies(cookies: Parameters<WebContext["setCookies"]>[0]) {
		return this.engine.setCookies(cookies);
	}
	cookies() {
		return this.engine.cookies();
	}
	route(pattern: string | RegExp, handler: Handler) {
		return this.engine.route(pattern, (r) => handler(new Route(r)));
	}
}
type NetworkEvent = { requestId: string; type: string; request: WebRequest };
type Received = {
	requestId: string;
	response: { url: string; headers: Record<string, string>; status: number };
};
export class Page extends Queries {
	private readonly events = new EventEmitter<Events>();
	readonly on = this.events.on.bind(this.events);
	readonly request: APIRequestContext;
	private current = "";
	private viewport: Size;
	private closed = false;
	private documentResponse?: Response;
	private readonly patterns = new Map<Pattern, string | RegExp>();
	constructor(
		readonly owner: BrowserContext,
		doc: DocumentSession,
		private readonly owns: boolean,
	) {
		super(doc);
		this.request = new APIRequestContext(owner.engine.app.baseUrl);
		this.viewport = owner.settings.viewport ?? { width: 1440, height: 900 };
	}
	get keyboard() {
		return this.doc.screen.keyboard;
	}
	get clock() {
		return this.owner.engine.clock;
	}
	get mouse() {
		const mouse = this.doc.screen.mouse;
		return {
			move: mouse.move.bind(mouse),
			down: mouse.down.bind(mouse),
			up: mouse.up.bind(mouse),
			wheel: mouse.wheel.bind(mouse),
			click: async (x: number, y: number) => {
				await mouse.move(x, y);
				await mouse.down();
				await mouse.up();
			},
		};
	}
	get webmcp() {
		const api = this.doc.screen.webMcp;
		return { tools: () => api.listTools(), callTool: api.callTool.bind(api) };
	}
	context() {
		return this.owner;
	}
	mainFrame() {
		return this;
	}
	async observe() {
		const s = this.doc.session;
		this.current = await this.doc.screen.url();
		this.viewport = await this.evaluate(() => ({
			width: innerWidth,
			height: innerHeight,
		}));
		const active = new Map<string, Request>();
		s.on<NetworkEvent>(
			"Network.requestWillBeSent",
			({ requestId, request, type }) => {
				const req = new Request(request, type, this);
				active.set(requestId, req);
				this.events.emit("request", req);
				this.owner.emit("request", req);
			},
		);
		s.on<Received>("Network.responseReceived", ({ requestId, response }) => {
			const req = active.get(requestId);
			if (!req) return;
			req.result = new Response(
				response,
				async () => {
					const data = await s.send<{ body: string; base64Encoded: boolean }>(
						"Network.getResponseBody",
						{ requestId },
					);
					return Buffer.from(data.body, data.base64Encoded ? "base64" : "utf8");
				},
				req,
			);
			if (req.isNavigationRequest()) this.documentResponse = req.result;
			this.events.emit("response", req.result);
		});
		s.on<{ requestId: string }>("Network.loadingFinished", ({ requestId }) => {
			const req = active.get(requestId);
			if (req) this.events.emit("requestfinished", req);
			active.delete(requestId);
		});
		s.on<{ requestId: string; errorText: string }>(
			"Network.loadingFailed",
			({ requestId, errorText }) => {
				const req = active.get(requestId);
				if (req) {
					req.errorText = errorText;
					this.events.emit("requestfailed", req);
				}
				active.delete(requestId);
			},
		);
		const navigate = (url: string) => {
			this.current = url;
			this.events.emit("framenavigated", this);
		};
		s.on<{ frame: { url: string; parentId?: string } }>(
			"Page.frameNavigated",
			({ frame }) => {
				if (!frame.parentId) navigate(frame.url);
			},
		);
		s.on<{ url: string }>("Page.navigatedWithinDocument", ({ url }) =>
			navigate(url),
		);
		s.on("Page.loadEventFired", () => this.events.emit("load"));
		s.on<{ type: string; args: { value?: unknown; description?: string }[] }>(
			"Runtime.consoleAPICalled",
			({ type, args }) =>
				this.events.emit("console", {
					type: () => type,
					text: () =>
						args
							.map((a) =>
								typeof a.value === "string"
									? a.value
									: (a.description ?? JSON.stringify(a.value)),
							)
							.join(" "),
				}),
		);
		s.on<{
			exceptionDetails: { text: string; exception?: { description: string } };
		}>("Runtime.exceptionThrown", ({ exceptionDetails: d }) =>
			this.events.emit("pageerror", Error(d.exception?.description ?? d.text)),
		);
		await s.send("Network.enable");
		await s.send("Runtime.enable");
	}
	url() {
		return this.current;
	}
	isClosed() {
		return this.closed;
	}
	async close() {
		this.closed = true;
		this.events.emit("close");
		this.owner.opened.delete(this);
		if (this.owns) await this.owner.close();
		else await this.doc.screen.close();
	}
	async goto(
		url: string,
		opts?: {
			timeout?: number;
			waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit";
		},
	) {
		this.documentResponse = undefined;
		if (opts?.waitUntil === "commit") {
			// SSR checks deliberately pause scripts that block DOMContentLoaded.
			const target = new URL(url, this.owner.settings.baseURL).href;
			const result = await this.doc.session.send<{ errorText?: string }>(
				"Page.navigate",
				{ url: target },
			);
			if (result.errorText) throw Error(result.errorText);
			await waitUntil(
				async () => (await this.doc.screen.url()) === target,
				opts.timeout ?? 15000,
				"Navigation did not commit",
			);
		} else {
			await this.doc.screen.navigate(url, {
				timeout: opts?.timeout,
				waitUntil: opts?.waitUntil ?? "load",
			});
		}
		this.current = await this.doc.screen.url();
		return this.documentResponse as Response | undefined;
	}
	async reload(options?: {
		waitUntil: "domcontentloaded" | "load";
		timeout?: number;
	}) {
		await this.doc.screen.reload(
			options?.timeout ? { timeout: options.timeout } : undefined,
		);
		return this.documentResponse;
	}
	goBack() {
		return this.doc.screen.back();
	}
	goForward() {
		return this.doc.screen.forward();
	}
	async setViewportSize(size: Size) {
		await this.owner.engine.setViewport(size);
		this.viewport = size;
	}
	viewportSize() {
		return this.viewport;
	}
	emulateMedia(options: Parameters<WebContext["emulateMedia"]>[0]) {
		return this.owner.engine.emulateMedia(options);
	}
	async evaluate<T, A = undefined>(fn: (arg: A) => T, arg?: Arg<A>) {
		return (await this.doc.evaluate<Awaited<T>>(fn, [arg])).value;
	}
	async evaluateHandle<T>(fn: () => T) {
		return new JSHandle<T>(
			this.doc.session,
			(await this.doc.evaluate<T>(fn, [], undefined, false, true)).objectId,
		);
	}
	async waitForFunction<T, A = undefined>(
		fn: (arg: A) => T,
		arg?: Arg<A>,
		opts?: { timeout?: number },
	) {
		return waitUntil(
			() => this.evaluate(fn, arg),
			opts?.timeout ?? 15000,
			"Waiting for " + fn,
			// Sample page readiness at frame cadence so server startup polling does
			// not add up to 150 ms to navigation measurements.
			16,
		);
	}
	waitForTimeout(ms: number) {
		return new Promise<void>((r) => setTimeout(r, ms));
	}
	async waitForLoadState(_state?: "load") {
		await this.waitForFunction(() => document.readyState === "complete");
	}
	async addInitScript<T = undefined>(fn: (arg: T) => unknown, arg?: T) {
		await this.owner.engine.addInitScript(
			`(${fn.toString()})(${JSON.stringify(arg)})`,
		);
	}
	async screenshot(options: { path?: string; fullPage?: boolean } = {}) {
		const { data } = await this.doc.session.send<{ data: string }>(
			"Page.captureScreenshot",
			{ format: "png", captureBeyondViewport: options.fullPage ?? false },
		);
		const bytes = Buffer.from(data, "base64");
		if (options.path) await writeFile(options.path, bytes);
		return bytes;
	}
	async route(
		pattern: Pattern,
		handler: Handler,
		options?: { times?: number },
	) {
		const key =
			typeof pattern === "function"
				? new RegExp(".*" + "(?:)".repeat(this.patterns.size))
				: pattern;
		this.patterns.set(pattern, key);
		await this.owner.engine.route(
			key,
			(r) =>
				typeof pattern === "function" && !pattern(new URL(r.request.url))
					? r.fallback()
					: handler(new Route(r)),
			options,
		);
	}
	unroute(pattern: Pattern, _handler?: Handler) {
		const key =
			typeof pattern === "function" ? this.patterns.get(pattern) : pattern;
		if (key === undefined) throw Error("Missing route " + pattern);
		return this.owner.engine.unroute(key);
	}
	unrouteAll() {
		return this.owner.engine.unrouteAll();
	}
	async waitForResponse(
		match:
			| string
			| RegExp
			| ((response: Response) => boolean | Promise<boolean>),
		options?: { timeout?: number },
	) {
		const r = await this.owner.engine.waitForResponse(
			typeof match === "function"
				? (r) => match(browserResponse(r, new Request(r.request)))
				: match,
			options,
		);
		return browserResponse(r, new Request(r.request));
	}
	async waitForRequest(
		match: string | RegExp | ((request: Request) => boolean),
		options?: { timeout?: number },
	) {
		return new Request(
			await this.owner.engine.waitForRequest(
				typeof match === "function" ? (r) => match(new Request(r)) : match,
				options,
			),
		);
	}
	waitForEvent(event: "popup"): Promise<Page>;
	waitForEvent(event: "filechooser"): Promise<FileChooser>;
	waitForEvent(
		event: "requestfinished",
		match: (request: Request) => boolean,
	): Promise<Request>;
	async waitForEvent(
		event: "popup" | "filechooser" | "requestfinished",
		match?: (request: Request) => boolean,
	) {
		if (event === "popup") return this.owner.waitForEvent("page");
		if (event === "filechooser") {
			const s = this.doc.session;
			const pending = s.once<{ backendNodeId: number }>(
				"Page.fileChooserOpened",
			);
			await s.send("Page.setInterceptFileChooserDialog", { enabled: true });
			try {
				return new FileChooser(s, (await pending).backendNodeId);
			} finally {
				await s.send("Page.setInterceptFileChooserDialog", { enabled: false });
			}
		}
		return new Promise<Request>((resolve) => {
			const onFinish = (req: Request) => {
				if (!match || match(req)) {
					this.events.off("requestfinished", onFinish);
					resolve(req);
				}
			};
			this.on("requestfinished", onFinish);
		});
	}
}
class FileChooser {
	constructor(
		private readonly session: CdpSession,
		private readonly backendNodeId: number,
	) {}
	element() {
		return {
			getAttribute: async (name: string) => {
				const { node } = await this.session.send<{
					node: { attributes: string[] };
				}>("DOM.describeNode", { backendNodeId: this.backendNodeId });
				const i = node.attributes.indexOf(name);
				return i < 0 ? null : node.attributes[i + 1];
			},
		};
	}
	async setFiles(input: string | string[] | FilePayload) {
		if (typeof input === "object" && !Array.isArray(input)) {
			const { object } = await this.session.send<{
				object: { objectId: string };
			}>("DOM.resolveNode", { backendNodeId: this.backendNodeId });
			await this.session.send("Runtime.callFunctionOn", {
				objectId: object.objectId,
				functionDeclaration: `function(name,type,bytes){const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name,{type}));this.files=dt.files;this.dispatchEvent(new Event("input",{bubbles:true}));this.dispatchEvent(new Event("change",{bubbles:true}))}`,
				arguments: [
					input.name,
					input.mimeType,
					input.buffer.toString("base64"),
				].map((value) => ({ value })),
			});
			return;
		}
		await this.session.send("DOM.setFileInputFiles", {
			backendNodeId: this.backendNodeId,
			files: typeof input === "string" ? [input] : input,
		});
	}
}
