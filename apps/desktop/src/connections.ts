import { readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	API_PREFIX,
	CONFIG_ROUTE,
	migrateLegacyServerUrl,
	mediaThumbnailPath,
} from "@solid-imager/core/http";
import { canTransferPixivSession } from "@solid-imager/core/external-viewer";
import { isRecord } from "@solid-imager/core/utils";
import type { DesktopBridge } from "@solid-imager/core/contract";

export function tauriSettingsPath() {
	const root =
		process.platform === "darwin"
			? join(homedir(), "Library", "Application Support")
			: process.platform === "win32"
				? (process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"))
				: process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
	return join(root, "dev.hmjn.solid-imager.desktop", "settings.json");
}

function endpoint(raw: string) {
	const url = new URL(raw);
	if (
		!["http:", "https:"].includes(url.protocol) ||
		url.username ||
		url.password
	)
		throw new Error("Invalid server URL");
	return migrateLegacyServerUrl(url.origin + url.pathname.replace(/\/+$/, ""));
}

// Copy only profile fields, never other keys from the Tauri store.
function profiles(value: unknown) {
	if (
		!isRecord(value) ||
		value.schemaVersion !== 1 ||
		!Array.isArray(value.servers)
	)
		return null;
	const servers = value.servers.flatMap((server: unknown) => {
		if (
			!isRecord(server) ||
			typeof server.id !== "string" ||
			!server.id.trim() ||
			typeof server.name !== "string" ||
			!server.name.trim() ||
			server.name.trim().length > 100 ||
			typeof server.baseUrl !== "string"
		)
			return [];
		try {
			return [
				{
					id: server.id.trim(),
					name: server.name.trim(),
					baseUrl: endpoint(server.baseUrl),
				},
			];
		} catch {
			return [];
		}
	});
	return {
		schemaVersion: 1,
		servers,
		activeServerId:
			servers.find((s) => s.id === value.activeServerId)?.id ?? null,
	};
}

async function read(path: string) {
	try {
		return JSON.parse(await readFile(path, "utf8")) as unknown;
	} catch (error) {
		if (isRecord(error) && error.code === "ENOENT") return undefined;
		if (error instanceof SyntaxError) return null;
		throw error;
	}
}

export function createConnections(
	directory: string,
	legacy = tauriSettingsPath(),
) {
	const file = join(directory, "connections.json");
	let route:
		| { key: string; base: string; controller: AbortController }
		| undefined;
	async function save(value: unknown) {
		const settings = profiles(value);
		if (
			!settings ||
			!isRecord(value) ||
			!Array.isArray(value.servers) ||
			settings.servers.length !== value.servers.length ||
			settings.activeServerId !== value.activeServerId
		)
			throw new Error("Invalid server settings");
		const tmp = file + "." + crypto.randomUUID();
		await writeFile(tmp, JSON.stringify(settings), { mode: 0o600, flag: "wx" });
		await rename(tmp, file);
	}
	const connection: DesktopBridge["connection"] = async (command) => {
		switch (command.action) {
			case "load": {
				const saved = await read(file);
				if (saved !== undefined) return JSON.stringify(profiles(saved));
				const old = await read(legacy);
				const initial = (isRecord(old) && profiles(old.serverSettings)) || {
					schemaVersion: 1,
					servers: [],
					activeServerId: null,
				};
				await save(initial);
				return JSON.stringify(initial);
			}
			case "save":
				await save(JSON.parse(command.json));
				return "";
			case "connect": {
				const saved = profiles(await read(file));
				const server = saved?.servers.find(
					(s) => s.id === saved.activeServerId,
				);
				if (
					server?.id !== command.expected?.id ||
					server?.baseUrl !== command.expected?.baseUrl
				)
					throw new Error("Server selection changed");
				route?.controller.abort();
				route = server
					? {
							key: crypto.randomUUID(),
							base: server.baseUrl,
							controller: new AbortController(),
						}
					: undefined;
				return route?.key ?? "";
			}
			case "health": {
				const response = await fetch(
					endpoint(command.url) + API_PREFIX + CONFIG_ROUTE,
					{ redirect: "error", signal: AbortSignal.timeout(5000) },
				);
				if (!response.ok) {
					await response.body?.cancel();
					return "";
				}
				const config: unknown = await response.json();
				return isRecord(config) && typeof config.version === "string"
					? config.version
					: "";
			}
			default:
				throw new Error("Unknown connection action");
		}
	};
	async function forward(request: Request, path: string) {
		const active = route;
		if (!active || !path.startsWith(active.key + API_PREFIX + "/"))
			return new Response(null, { status: 404 });
		const apiPath = path.slice(active.key.length);
		if (!canTransferPixivSession(new URL(active.base))) {
			// Refuse credentials even for direct WebView requests that bypass the account dialog.
			let decoded: string;
			try {
				decoded = decodeURIComponent(apiPath);
			} catch {
				return new Response(null, { status: 400 });
			}
			if (
				request.headers.has("authorization") ||
				/^\/api\/viewer\/pixiv\/(session(?:-codes)?|browser)(?:\/|$)/i.test(
					decoded.replace(/\/+/g, "/"),
				)
			)
				return new Response(null, { status: 403 });
		}
		const headers = new Headers();
		for (const key of [
			"accept",
			"authorization",
			"content-type",
			"range",
			"if-range",
			"last-event-id",
		]) {
			const value = request.headers.get(key);
			if (value) headers.set(key, value);
		}
		try {
			const response = await fetch(
				active.base + apiPath + new URL(request.url).search,
				{
					headers,
					method: request.method,
					body: request.body,
					redirect: "manual",
					signal: AbortSignal.any([request.signal, active.controller.signal]),
				},
			);
			if (response.status >= 300 && response.status < 400) {
				await response.body?.cancel();
				return new Response(null, { status: 502 });
			}
			const out = new Headers();
			for (const key of [
				"content-type",
				"content-disposition",
				"content-range",
				"accept-ranges",
				"etag",
				"last-modified",
				"retry-after",
			]) {
				const value = response.headers.get(key);
				if (value) out.set(key, value);
			}
			// Keep only successful, private thumbnail caching. URLs are scoped
			// to the active connection key, never shared across server switches.
			const [, , , sourceId, , mediaId] = apiPath.split("/");
			const cache = response.headers.get("cache-control");
			if (
				request.method === "GET" &&
				response.status === 200 &&
				!headers.has("authorization") &&
				sourceId &&
				mediaId &&
				apiPath === mediaThumbnailPath(sourceId, mediaId) &&
				out.get("content-type") === "image/webp" &&
				cache &&
				/^private, max-age=\d+(, immutable)?$/i.test(cache)
			)
				out.set("cache-control", cache);
			return new Response(response.body, {
				headers: out,
				status: response.status,
			});
		} catch {
			return new Response(null, { status: 502 });
		}
	}
	return { connection, forward };
}
