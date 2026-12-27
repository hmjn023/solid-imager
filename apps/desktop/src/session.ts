/** One navigation can exchange a short-lived launch URL for an HttpOnly session. */
export function createSession() {
	const launch = "/_desktop/start/" + crypto.randomUUID();
	const cookie = "imager-" + crypto.randomUUID() + "=" + crypto.randomUUID();
	let used = false;
	function authorize(request: Request, origin: string) {
		const url = new URL(request.url);
		const denied = () => new Response(null, { status: 403 });
		if (url.origin !== origin || request.headers.get("host") !== url.host)
			return denied();
		if (!used && url.pathname === launch && request.method === "GET") {
			used = true;
			return new Response(null, {
				status: 303,
				headers: {
					Location: "/search",
					"Set-Cookie": cookie + "; Path=/; HttpOnly; SameSite=Strict",
					"Cache-Control": "no-store",
					"Referrer-Policy": "no-referrer",
				},
			});
		}
		const site = request.headers.get("sec-fetch-site");
		const source = request.headers.get("origin");
		if (
			(site && site !== "none" && site !== "same-origin") ||
			(source && source !== origin)
		)
			return denied();
		if (!request.headers.get("cookie")?.split(/;\s*/).includes(cookie))
			return denied();
	}
	return { launch, cookie, authorize };
}
