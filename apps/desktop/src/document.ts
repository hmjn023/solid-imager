/** Electrobun injects its trusted preload before the first SSR head node on CEF.
 * Keep framing protection in HTTP and enforce the remaining policy before any
 * application content. Remove only the injected prefix before Solid hydrates.
 */
export function desktopDocument(response: Response, token: string) {
	const headers = new Headers(response.headers);
	const policy = headers.get("content-security-policy");
	const nonce = policy?.match(/'nonce-([a-f0-9]+)'/)?.[1];
	if (!policy || !nonce || !/^[a-f0-9-]+$/.test(token))
		throw new Error("Invalid desktop document");
	const meta = policy
		.split("; ")
		.filter((part) => !part.startsWith("frame-ancestors "))
		.map((part) =>
			part.startsWith("connect-src ") ? part + " ws://127.0.0.1:*" : part,
		)
		.join("; ")
		.replaceAll("&", "&amp;")
		.replaceAll('"', "&quot;");
	headers.set("content-security-policy", "frame-ancestors 'none'");
	headers.set("cache-control", "no-store");
	headers.delete("content-length");
	const prefix = `<meta http-equiv="Content-Security-Policy" content="${meta}"><script nonce="${nonce}">document.documentElement.dataset.desktopToken="${token}";while(document.currentScript.previousSibling)document.currentScript.previousSibling.remove();document.currentScript.remove()</script>`;
	const stream = new Response(response.body, {
		status: response.status,
		headers,
	});
	return new HTMLRewriter()
		.on("head", {
			element(head) {
				head.prepend(prefix, { html: true });
			},
		})
		.transform(stream);
}
