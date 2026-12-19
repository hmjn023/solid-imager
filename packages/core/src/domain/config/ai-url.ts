const LOCAL_AI_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

/** Resolve an off-host inference target for operations that can use local files. */
export function resolveRemoteAiUrl(baseUrl?: string): string | undefined {
	const url = baseUrl?.trim();
	if (!url || !URL.canParse(url)) return undefined;
	return LOCAL_AI_HOSTS.has(new URL(url).hostname) ? undefined : url;
}
