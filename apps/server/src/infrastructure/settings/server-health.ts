import {
	API_PREFIX,
	CONFIG_ROUTE,
	resolveServerUrl,
} from "@solid-imager/core/http";
import { t } from "@solid-imager/i18n";
import { desktopRequest } from "../desktop";

/** Endpoint probed and elapsed time for a successful configuration request. */
export type ServerHealthResult = {
	endpoint: string;
	latencyMs: number;
};

function buildHealthEndpoint(baseUrl: string): string {
	const parsed = new URL(baseUrl.trim());
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(t("serverSettings.httpUrlRequired"));
	}
	if (parsed.username || parsed.password) {
		throw new Error(t("serverSettings.noEmbeddedCredentials"));
	}
	return resolveServerUrl(parsed.href, API_PREFIX + CONFIG_ROUTE);
}

export async function checkServerHealth(
	baseUrl: string,
): Promise<ServerHealthResult> {
	const endpoint = buildHealthEndpoint(baseUrl);
	const startedAt = performance.now();
	const version = await desktopRequest("health", { url: baseUrl });
	if (!version) throw new Error(t("serverSettings.invalidApiResponse"));
	return { endpoint, latencyMs: Math.round(performance.now() - startedAt) };
}
