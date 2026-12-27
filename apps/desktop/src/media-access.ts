export type MediaAccess = { base: string; cefKey?: string };
export const VIEW_HEADER = "X-Solid-Imager-View";

// Only the local proxy may receive the per-launch credential, including on redirects.
export function createViewFetch(access: Promise<MediaAccess>) {
	return async (input: RequestInfo | URL, init?: RequestInit) => {
		const { base, cefKey } = await access;
		if (!cefKey) return fetch(input, init);
		const url =
			input instanceof Request ? input.url : new URL(input, location.href).href;
		if (!url.startsWith(base + "/")) return fetch(input, init);
		const headers = new Headers(
			init?.headers ?? (input instanceof Request ? input.headers : undefined),
		);
		headers.set(VIEW_HEADER, cefKey);
		return fetch(input, { ...init, headers, redirect: "error" });
	};
}
