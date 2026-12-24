import { migrateLegacyServerUrl } from "@solid-imager/core/http";
import { connectionSettingsSchema, type ConnectionSettings } from "./schema";

export const DEFAULT_API_URL = "http://localhost:3000";

function migrateConnectionSettings(
	settings: ConnectionSettings,
): ConnectionSettings {
	const selectedSourceIds = { ...settings.selectedSourceIds };
	for (const [url, sourceId] of Object.entries(settings.selectedSourceIds)) {
		const baseUrl = migrateLegacyServerUrl(url);
		if (baseUrl === url) continue;
		selectedSourceIds[baseUrl] ??= sourceId;
		delete selectedSourceIds[url];
	}
	return {
		...settings,
		apiUrl: migrateLegacyServerUrl(settings.apiUrl),
		selectedSourceIds,
	};
}

/** Read the URL and its saved source from a single storage snapshot. */
export async function readConnectionSettings(): Promise<ConnectionSettings> {
	const stored = await chrome.storage.local.get([
		"connectionSettings",
		"apiUrl",
		"selectedSourceId",
	]);
	if (stored.connectionSettings !== undefined) {
		return migrateConnectionSettings(
			connectionSettingsSchema.assert(stored.connectionSettings),
		);
	}
	// The old global selection belongs only to the URL saved alongside it.
	const apiUrl =
		typeof stored.apiUrl === "string" && stored.apiUrl
			? migrateLegacyServerUrl(stored.apiUrl)
			: DEFAULT_API_URL;
	return connectionSettingsSchema.assert({
		apiUrl,
		generation: 0,
		selectedSourceIds:
			typeof stored.selectedSourceId === "string"
				? { [apiUrl]: stored.selectedSourceId }
				: {},
	});
}

// Settings mutations are handled in the background only. Serialize read/modify/write,
// including failures, so two popup edits cannot lose a server's saved selection.
let pendingWrite: Promise<void> = Promise.resolve();
export function updateConnectionSettings(
	change: (current: ConnectionSettings) => ConnectionSettings,
): Promise<ConnectionSettings> {
	const write = pendingWrite.then(async () => {
		const next = migrateConnectionSettings(
			connectionSettingsSchema.assert(change(await readConnectionSettings())),
		);
		await chrome.storage.local.set({ connectionSettings: next });
		return next;
	});
	pendingWrite = write.then(
		() => {},
		() => {},
	);
	return write;
}
