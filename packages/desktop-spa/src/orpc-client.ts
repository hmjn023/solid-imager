import {
	initializeServerSettings,
	getActiveServer,
} from "./infrastructure/settings/server-settings";
import { bindUiSession } from "@solid-imager/ui/session";
import { createClient, type ClientOptions } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { host } from "#desktop-host";
import {
	getApiBaseUrl,
	isDevelopmentProxy,
	setApiBaseUrl,
} from "~/infrastructure/api-base";

export const fetchServer: NonNullable<ClientOptions["fetch"]> = (url, init) =>
	isDevelopmentProxy() ? fetch(url, init) : host.fetch(url, init);

export const bridge =
	import.meta.env.MODE === "electrobun" ? window.solidImagerDesktop : undefined;
if (import.meta.env.MODE === "electrobun" && !bridge)
	throw new Error("Electrobun IPC unavailable");

// Bind each document to one transport. Changing profiles reloads the document.
async function bindConnection() {
	if (!bridge) return {};
	try {
		await initializeServerSettings();
		const remote = getActiveServer();
		const key = await bridge.connection({
			action: "connect",
			expected: remote ? { id: remote.id, baseUrl: remote.baseUrl } : null,
		});
		if (Boolean(key) !== Boolean(remote))
			throw new Error("Server selection changed");
		setApiBaseUrl((await bridge.mediaBase) + (key ? "/remote/" + key : ""));
		return {
			local: remote ? undefined : bridge,
			viewerConnection: remote
				? { id: remote.id, url: remote.baseUrl }
				: { id: "local", url: null },
		};
	} catch (error) {
		return {
			error:
				error instanceof Error
					? error
					: new Error("Connection settings unavailable"),
		};
	}
}
const binding = await bindConnection();
export const desktop = binding.local;
export const viewerConnection = binding.viewerConnection;
if (viewerConnection) bindUiSession(viewerConnection);
export const connectionError = binding.error;
const http = createClient(appContract, {
	url: getApiBaseUrl,
	fetch: fetchServer,
});
// oRPC clients resolve methods lazily, so spreading a client drops its procedures.
function overlay<T extends object>(base: T, overrides: Partial<T>): T {
	return new Proxy(base, {
		get(target, key, receiver) {
			return Object.hasOwn(overrides, key)
				? Reflect.get(overrides, key)
				: Reflect.get(target, key, receiver);
		},
	});
}
function embedded(local: typeof http) {
	return overlay(local, {
		viewer: http.viewer,
		jobs: overlay(local.jobs, { downloadArtifact: http.jobs.downloadArtifact }),
		media: overlay(local.media, { upload: http.media.upload }),
		sources: overlay(local.sources, {
			enqueueImport: http.sources.enqueueImport,
		}),
		ai: overlay(local.ai, {
			segmentRegion: http.ai.segmentRegion,
			tag: (input, options) =>
				("file" in input ? http : local).ai.tag(input, options),
			tagOppaiOracle: (input, options) =>
				("file" in input ? http : local).ai.tagOppaiOracle(input, options),
			detectAndCropCharacters: (input, options) =>
				("file" in input ? http : local).ai.detectAndCropCharacters(
					input,
					options,
				),
		}),
	});
}
export const client = desktop ? embedded(desktop.client) : http;
export const orpc = client;

export function configureApiBaseUrl(baseUrl: string): void {
	setApiBaseUrl(baseUrl);
}
