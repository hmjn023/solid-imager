function readPublicOrigin(value: string | undefined): string | undefined {
	if (!value) return undefined;
	const url = new URL(value);
	if (
		!["https:", "http:"].includes(url.protocol) ||
		url.username ||
		url.password ||
		url.pathname !== "/" ||
		url.search ||
		url.hash
	) {
		throw new Error(
			"API_PUBLIC_ORIGIN must be an HTTP(S) origin without credentials, path, query or fragment",
		);
	}
	return url.origin;
}

export const API_PUBLIC_ORIGIN = readPublicOrigin(
	process.env.API_PUBLIC_ORIGIN,
);

export function resolvePublicOrigin(request: Request): string {
	return API_PUBLIC_ORIGIN ?? new URL(request.url).origin;
}

export function canSendWriteRequest(
	request: Request,
	requestOrigin: string,
): boolean {
	const origin = request.headers.get("origin");
	const site = request.headers.get("sec-fetch-site");
	// A Chrome extension with host permission can already send requests to this server.
	if (origin && /^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return true;
	if (site === "cross-site" || site === "same-site") return false;
	return (
		site === "same-origin" ||
		origin === null ||
		origin === API_PUBLIC_ORIGIN ||
		origin === requestOrigin
	);
}
