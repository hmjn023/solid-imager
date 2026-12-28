import { BrowserView } from "electrobun/bun/browser-view";
import { createIpcHandlers, DESKTOP_PORT } from "./ipc";
import { desktopDocument } from "./document";
import { openExternal } from "./external";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { migrateDesktopConfig } from "./config";
import { homedir } from "node:os";
import { openFileDialog } from "electrobun/bun/utils";
import { BrowserWindow } from "electrobun/bun/browser-window";
import { migratePglite } from "@solid-imager/backend/migrate";
import { configureVideoTools } from "@solid-imager/backend/utils/ffmpeg";
import { createClient } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { isRecord } from "@solid-imager/core/utils";
import { createConnections, profiles } from "./connections";
import { createFolderRegistration } from "./folder";
import { createModels } from "./models";
import { createSession } from "./session";
import { verifyVideoTools } from "./verify-video";
import { seed, verifyWebView } from "./fixtures";

interface WebApp {
	fetch(request: Request): Response | Promise<Response>;
	closeServer(): Promise<void>;
	hasPendingModelWork(): Promise<boolean>;
	configureVideoTools: typeof configureVideoTools;
}
function isWebApp(value: unknown): value is WebApp {
	return (
		isRecord(value) &&
		[
			"fetch",
			"closeServer",
			"hasPendingModelWork",
			"configureVideoTools",
		].every((key) => typeof value[key] === "function")
	);
}

export async function runDesktop(directory: string, verify: boolean) {
	await mkdir(directory, { recursive: true });
	const data = join(directory, "postgres");
	const home = join(directory, "models");
	const libs = join(import.meta.dir, "_libs");
	const encoder = join(import.meta.dir, "../web/server/_libs/ffmpeg");
	const probe = join(libs, "video/ffprobe");
	Object.assign(process.env, {
		DB_HOST: "pglite",
		NODE_ENV: "production",
		PGLITE_DATA_DIR: data,
		HF_HOME: home,
		ORT_DYLIB_PATH: join(libs, "onnxruntime/libonnxruntime.so.1.29.0"),
		SOLID_IMAGER_JOB_TRANSFER_DIR: join(directory, "transfers"),
		SOLID_IMAGER_DESKTOP_BATCHES: "1",
		CHARACTER_CLUSTERING_DIR: join(directory, "character-clustering"),
	});
	if (verify) {
		delete process.env.CONFIG_PATH;
		delete process.env.SOLID_IMAGER_HOME;
		process.env.XDG_CONFIG_HOME = join(directory, "../.config");
		process.env.XDG_CACHE_HOME = join(directory, "../.cache");
		configureVideoTools(encoder, probe);
		await verifyVideoTools(directory);
	}
	const { connection, forward } = createConnections(
		directory,
		verify ? join(directory, "test-settings.json") : undefined,
	);
	async function load() {
		const saved = profiles(JSON.parse(await connection({ action: "load" })));
		if (!saved) throw new Error("Invalid desktop profiles");
		return saved;
	}
	async function activeProfile() {
		const saved = await load();
		return (
			saved.servers.find((item) => item.id === saved.activeServerId) ?? null
		);
	}
	let active = await activeProfile();
	let remote = await connection({ action: "connect", expected: active });
	const session = createSession();
	const ready = Promise.withResolvers<
		{ ipcProject: string; restored: boolean; origin: string } | undefined
	>();
	let stopped = false;
	let handle: ((request: Request) => Promise<Response>) | undefined;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: DESKTOP_PORT,
		idleTimeout: 255,
		fetch(request, listener) {
			const response = session.authorize(request, listener.url.origin);
			if (response) return response;
			return handle?.(request) ?? new Response(null, { status: 503 });
		},
	});
	const origin = server.url.origin;
	process.env.SOLID_IMAGER_DESKTOP_ORIGIN = origin;
	const client = createClient(appContract, {
		url: origin,
		fetch: (url, init) => {
			const headers = new Headers(init?.headers);
			headers.set("cookie", session.cookie);
			return fetch(url, { ...init, headers, redirect: "error" });
		},
	});
	const folder = createFolderRegistration(client.sources, () =>
		openFileDialog({
			startingFolder: homedir(),
			canChooseFiles: false,
			canChooseDirectory: true,
			allowsMultipleSelection: false,
		}),
	);
	try {
		await migrateDesktopConfig(directory);
		await migratePglite(data, join(import.meta.dir, "../drizzle"));
		const app: unknown = await import(
			join(import.meta.dir, "../web/server/index.mjs")
		);
		if (!isWebApp(app)) throw new Error("Invalid desktop Nitro build");
		app.configureVideoTools(encoder, probe);
		const manager = createModels(home, () => app.hasPendingModelWork());
		async function invoke(
			action: string,
			input: Record<string, unknown>,
		): Promise<unknown> {
			switch (action) {
				case "identity":
					return { id: active?.id ?? "local", url: active?.baseUrl ?? null };
				case "external":
					if (typeof input.url === "string") {
						await openExternal(input.url);
						return true;
					}
					break;
				case "profiles":
					return load();
				case "save": {
					await connection({ action: "save", json: JSON.stringify(input) });
					const expected = await activeProfile();
					if (
						active?.id !== expected?.id ||
						active?.baseUrl !== expected?.baseUrl
					) {
						remote = await connection({ action: "connect", expected });
						active = expected;
						ipc.reset();
					}
					return true;
				}
				case "health":
					if (typeof input.url === "string")
						return connection({ action: "health", url: input.url });
					break;
				case "folder":
					if (!remote) return folder();
					break;
				case "models": {
					if (remote) break;
					const { action, id } = input;
					if (action === "list") return manager.models({ action });
					if (
						(action === "download" ||
							action === "cancel" ||
							action === "remove") &&
						(id === "ccip" || id === "pixai" || id === "gemma")
					)
						return manager.models({ action, id });
					break;
				}
				case "ready":
					if (
						verify &&
						!remote &&
						typeof input.id === "string" &&
						typeof input.restored === "boolean"
					) {
						const project = await client.projects.get({ id: input.id });
						if (project.name !== "IPC persistence")
							throw new Error("Unexpected IPC project");
						ready.resolve({
							ipcProject: input.id,
							restored: input.restored,
							origin,
						});
						return true;
					}
					break;
				case "failed":
					if (verify) {
						ready.reject(new Error(String(input.error)));
						return true;
					}
					break;
			}
			throw new Error("Unsupported desktop action");
		}
		const dispatch = async (request: Request) =>
			remote
				? forward(request, remote + new URL(request.url).pathname)
				: app.fetch(request);
		const ipc = createIpcHandlers(origin, dispatch, invoke);
		const script = Bun.file(join(import.meta.dir, "../views/desktop/index.js"));
		try {
			handle = async (request) => {
				const path = new URL(request.url).pathname;
				if (path === "/_desktop/bridge.js")
					return new Response(script, {
						headers: {
							"Content-Type": "text/javascript",
							"Cache-Control": "no-store",
							"X-Content-Type-Options": "nosniff",
						},
					});
				if (path.startsWith("/_desktop/"))
					return new Response(null, { status: 404 });
				if (path.startsWith("/api/")) {
					const result = await dispatch(request);
					const headers = new Headers(result.headers);
					headers.set("Cache-Control", "no-store");
					headers.set("X-Content-Type-Options", "nosniff");
					headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
					return new Response(result.body, { status: result.status, headers });
				}
				const result = await app.fetch(request);
				const dest = request.headers.get("sec-fetch-dest");
				if (
					(dest === "document" ||
						(!dest && request.headers.get("accept")?.includes("text/html"))) &&
					result.headers.get("content-type")?.startsWith("text/html") &&
					result.headers.has("content-security-policy")
				)
					return desktopDocument(result, ipc.beginDocument());
				return result;
			};
			const report = verify
				? await seed(client, directory, origin, session.cookie)
				: undefined;
			console.log("Solid Imager listening on " + origin);
			const window = new BrowserWindow({
				title: "Solid Imager",
				url: origin + session.launch,
				frame: { x: 40, y: 40, width: 1180, height: 850 },
				hidden: false,
				sandbox: false,
				rpc: BrowserView.defineRPC({ handlers: ipc.handlers }),
				navigationRules: JSON.stringify(["^*", origin + "/*"]),
			});
			window.on("close", () =>
				verify
					? ready.reject(new Error("Closed before verification"))
					: ready.resolve(undefined),
			);
			const poll = verify
				? setInterval(
						() => window.webview.executeJavascript(verifyWebView),
						500,
					)
				: undefined;
			const timeout = verify
				? setTimeout(
						() => ready.reject(new Error("WebView verification timeout")),
						45000,
					)
				: undefined;
			try {
				const verified = await ready.promise;
				return report && verified ? { ...report, ...verified } : undefined;
			} finally {
				clearInterval(poll);
				clearTimeout(timeout);
			}
		} finally {
			ipc.reset();
			await server.stop(true);
			stopped = true;
			await manager.close();
			await app.closeServer();
		}
	} finally {
		if (!stopped) await server.stop(true);
	}
}
