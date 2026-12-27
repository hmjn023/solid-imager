import "@solid-imager/core/ark-config";
import { t } from "@solid-imager/i18n";
import {
	migrateLegacyServerUrl,
	resolveServerUrl,
	SCALAR_DOCS_PATH,
} from "@solid-imager/core/http";
import { host } from "#desktop-host";
import type { SettingsStore } from "../../host";
import { type } from "arktype";
import {
	getBuildTimeServerUrl,
	setApiBaseUrl,
} from "~/infrastructure/api-base";
import { queryClient } from "~/query-client";

const embedded = import.meta.env.MODE === "electrobun";
const SETTINGS_FILE = "settings.json";
const SETTINGS_KEY = "serverSettings";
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
let storePromise: Promise<SettingsStore> | null = null;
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

function createBuildTimeServerId(baseUrl: string): string {
	let hash = 14_695_981_039_346_656_037n;
	for (const character of baseUrl) {
		hash = BigInt.asUintN(
			64,
			(hash ^ BigInt(character.codePointAt(0) ?? 0)) * 1_099_511_628_211n,
		);
	}
	return `buildtime-${hash.toString(16)}`;
}

function createInitialSettings(): ServerSettings {
	if (embedded) return { schemaVersion: 1, servers: [], activeServerId: null };
	const baseUrl = normalizeUrl(getBuildTimeServerUrl());
	const server: ServerConnection = {
		baseUrl,
		id: createBuildTimeServerId(baseUrl),
		name: "Default server",
	};
	return {
		activeServerId: server.id,
		schemaVersion: SETTINGS_VERSION,
		servers: [server],
	};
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

async function getStore(): Promise<SettingsStore> {
	if (!storePromise) {
		if (!host.loadStore) throw new Error("Server settings unavailable");
		storePromise = host.loadStore(SETTINGS_FILE);
	}
	return storePromise;
}

/**
 * Loads settings once, replacing missing or invalid persisted data with the build-time default.
 *
 * @returns The cached or newly initialized settings.
 * @throws If loading or saving the settings store fails.
 */
export async function initializeServerSettings(): Promise<ServerSettings> {
	if (settings) {
		return settings;
	}

	const store = await getStore();
	const stored = await store.get(SETTINGS_KEY);
	const parsed = serverSettingsSchema(stored);
	const isValid = !(parsed instanceof type.errors);
	let shouldPersist = !isValid;
	if (isValid) {
		try {
			settings = normalizeSettings(parsed);
			shouldPersist = parsed.servers.some(
				({ baseUrl }) => migrateLegacyServerUrl(baseUrl) !== baseUrl,
			);
		} catch {
			settings = createInitialSettings();
			shouldPersist = true;
		}
	} else {
		settings = createInitialSettings();
	}

	if (shouldPersist) {
		await store.set(SETTINGS_KEY, settings);
		await store.save();
	}
	if (!settings) {
		throw new Error("Server settings initialization did not produce settings.");
	}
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

/** Returns the selected profile, or null when no profile is selected. */
export function getActiveServer(): ServerConnection | null {
	const current = getServerSettings();
	return (
		current.servers.find((server) => server.id === current.activeServerId) ??
		null
	);
}

/** Returns the selected server’s documentation URL, even when the API uses the Vite proxy. */
export function getApiDocsUrl(): string | undefined {
	const server = getActiveServer();
	return server
		? resolveServerUrl(server.baseUrl, SCALAR_DOCS_PATH)
		: undefined;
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
	const oldServer = previous.servers.find(
		(server) => server.id === previous.activeServerId,
	);
	const nextServer = normalized.servers.find(
		(server) => server.id === normalized.activeServerId,
	);
	const changedConnection =
		oldServer?.id !== nextServer?.id ||
		oldServer?.baseUrl !== nextServer?.baseUrl;
	const store = await getStore();
	try {
		await store.set(SETTINGS_KEY, normalized);
		await store.save();
	} catch (error) {
		try {
			await store.set(SETTINGS_KEY, previous);
			await store.save();
		} catch (rollbackError) {
			throw new AggregateError(
				[error, rollbackError],
				"Failed to save server settings and restore the previous saved settings.",
			);
		}
		throw error;
	}
	settings = normalized;
	if (nextServer && !embedded) setApiBaseUrl(nextServer.baseUrl);
	if (changedConnection) queryClient.clear();

	return normalized;
}

/** Serializes settings commits and connection changes against the latest configuration. */
export function saveServerSettings(
	next: ServerSettings,
): Promise<ServerSettings> {
	return serializeMutation(() => commitSettings(next));
}

/** Adds a fully validated profile, selecting it if no server is active. */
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
			activeServerId: current.activeServerId ?? server.id,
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
				current.activeServerId === id
					? embedded
						? null
						: (servers[0]?.id ?? null)
					: current.activeServerId,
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
