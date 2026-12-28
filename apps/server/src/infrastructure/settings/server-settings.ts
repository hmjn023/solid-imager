import "@solid-imager/core/ark-config";
import { t } from "@solid-imager/i18n";
import { migrateLegacyServerUrl } from "@solid-imager/core/http";
import { type } from "arktype";
import { desktopRequest } from "../desktop";
const SETTINGS_VERSION = 1;

const serverConnectionSchema = type({
	id: type("string.trim").to("string >= 1"),
	name: type("string.trim").to("1 <= string <= 100"),
	baseUrl: type("string.trim")
		.to("string.url")
		.narrow((value, ctx) => {
			const parsed = URL.parse(value);
			return (
				(parsed !== null &&
					(parsed.protocol === "http:" || parsed.protocol === "https:") &&
					!parsed.username &&
					!parsed.password) ||
				ctx.reject({
					message: t(
						"serverSettings.serverURLMustUseHttpOrHttpsWithoutEmbedded",
					),
				})
			);
		}),
});

const serverSettingsSchema = type({
	schemaVersion: type.unit(SETTINGS_VERSION),
	activeServerId: type("string.trim").to("string >= 1").or("null"),
	servers: serverConnectionSchema.array(),
});

/** A named server profile with a normalized HTTP(S) URL and stable cache identity. */
export type ServerConnection = typeof serverConnectionSchema.infer;
/** Persisted server profiles and the selected profile, if any. */
export type ServerSettings = typeof serverSettingsSchema.infer;

let settings: ServerSettings | null = null;
let mutation: Promise<void> = Promise.resolve();
function serializeMutation<T>(action: () => Promise<T>): Promise<T> {
	const pending = mutation.then(action, action);
	mutation = pending.then(
		() => {},
		() => {},
	);
	return pending;
}

function createId(): string {
	return crypto.randomUUID();
}

function normalizeUrl(value: string): string {
	const parsed = new URL(value.trim());
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error("Server URL must use http or https.");
	}
	if (parsed.username || parsed.password) {
		throw new Error("Credentials must not be embedded in the server URL.");
	}
	parsed.hash = "";
	parsed.search = "";
	parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
	return migrateLegacyServerUrl(parsed.toString().replace(/\/$/, ""));
}

function normalizeSettings(value: ServerSettings): ServerSettings {
	const seenIds = new Set<string>();
	const servers = value.servers.reduce<ServerConnection[]>((result, server) => {
		if (seenIds.has(server.id)) {
			return result;
		}
		seenIds.add(server.id);
		result.push({
			baseUrl: normalizeUrl(server.baseUrl),
			id: server.id,
			name: server.name.trim(),
		});
		return result;
	}, []);
	const activeServerId =
		value.activeServerId &&
		servers.some((server) => server.id === value.activeServerId)
			? value.activeServerId
			: null;
	return {
		activeServerId,
		schemaVersion: SETTINGS_VERSION,
		servers,
	};
}

export async function initializeServerSettings(): Promise<ServerSettings> {
	settings = normalizeSettings(
		serverSettingsSchema.assert(await desktopRequest("profiles")),
	);
	return settings;
}

/**
 * Returns the in-memory settings.
 *
 * @throws If initializeServerSettings has not completed.
 */
export function getServerSettings(): ServerSettings {
	if (!settings) {
		throw new Error(
			"Server settings are not initialized. Call initializeServerSettings() first.",
		);
	}
	return settings;
}

/** Validates candidates before saving settings. */
function validateSettings(value: ServerSettings): ServerSettings {
	return normalizeSettings(serverSettingsSchema.assert(value));
}

async function commitSettings(next: ServerSettings): Promise<ServerSettings> {
	const normalized = validateSettings(next);
	const previous = getServerSettings();
	for (const server of normalized.servers) {
		const existing = previous.servers.find((item) => item.id === server.id);
		if (existing && existing.baseUrl !== server.baseUrl)
			throw new Error(
				"A changed server URL requires a new cache identity. Use updateServerConnection().",
			);
	}
	await desktopRequest("save", normalized);
	settings = normalized;
	return normalized;
}

/** Save and select in one request. Changing profile invalidates this document’s RPC access. */
export function addServerConnection(input: {
	baseUrl: string;
	name: string;
}): Promise<ServerConnection> {
	return serializeMutation(async () => {
		const current = getServerSettings();
		const server = serverConnectionSchema.assert({
			baseUrl: normalizeUrl(input.baseUrl),
			id: createId(),
			name: input.name.trim(),
		});
		await commitSettings({
			...current,
			activeServerId: server.id,
			servers: [...current.servers, server],
		});
		return server;
	});
}

/** Removes a profile and selects a fallback when necessary. */
export function removeServerConnection(id: string): Promise<void> {
	return serializeMutation(async () => {
		const current = getServerSettings();
		if (!current.servers.some((server) => server.id === id)) return;
		const servers = current.servers.filter((server) => server.id !== id);
		await commitSettings({
			...current,
			activeServerId:
				current.activeServerId === id ? null : current.activeServerId,
			servers,
		});
	});
}

/** Changes cache identity on URL edits; name-only edits retain the open connection. */
export function updateServerConnection(
	server: ServerConnection,
): Promise<ServerConnection> {
	return serializeMutation(async () => {
		const current = getServerSettings();
		const existing = current.servers.find((item) => item.id === server.id);
		if (!existing) throw new Error("The selected server does not exist.");
		const baseUrl = normalizeUrl(server.baseUrl);
		const urlChanged = existing.baseUrl !== baseUrl;
		const updated = serverConnectionSchema.assert({
			...server,
			id: urlChanged ? createId() : existing.id,
			baseUrl,
			name: server.name.trim(),
		});
		await commitSettings({
			...current,
			activeServerId:
				current.activeServerId === existing.id
					? updated.id
					: current.activeServerId,
			servers: current.servers.map((item) =>
				item.id === existing.id ? updated : item,
			),
		});
		return updated;
	});
}

export function activateLocalLibrary() {
	return serializeMutation(() =>
		commitSettings({ ...getServerSettings(), activeServerId: null }),
	);
}

/** Selects a server and updates the API target and query cache. */
export function activateServer(id: string): Promise<ServerConnection> {
	return serializeMutation(async () => {
		const current = getServerSettings();
		const server = current.servers.find((item) => item.id === id);
		if (!server) throw new Error("The selected server does not exist.");
		await commitSettings({ ...current, activeServerId: id });
		return server;
	});
}
