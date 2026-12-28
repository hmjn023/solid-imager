import { expect, it } from "vitest";
import { createSession } from "./session";

const origin = "http://127.0.0.1:31819";
function request(path: string, headers: Record<string, string> = {}) {
	return new Request(origin + path, {
		headers: { host: new URL(origin).host, ...headers },
	});
}
it("exchanges the launch URL once and isolates desktop sessions", () => {
	const session = createSession();
	const launch = request(session.launch);
	const start = session.authorize(launch, origin);
	expect(start?.status).toBe(303);
	expect(start?.headers.get("location")).toBe("/search");
	expect(start?.headers.get("set-cookie")).toContain(
		"HttpOnly; SameSite=Strict",
	);
	expect(session.authorize(launch, origin)?.status).toBe(403);
	const valid = request("/api/health", { cookie: session.cookie });
	expect(session.authorize(valid, origin)).toBeUndefined();
	expect(createSession().authorize(valid, origin)?.status).toBe(403);
});
it("rejects absent credentials, foreign origins, sibling ports and mismatched hosts", () => {
	const session = createSession();
	const cases: Record<string, string>[] = [
		{},
		{ cookie: session.cookie, origin: "https://example.org" },
		{ cookie: session.cookie, "sec-fetch-site": "same-site" },
		{ cookie: session.cookie, host: "example.org" },
	];
	for (const headers of cases) {
		expect(
			session.authorize(request("/api/health", headers), origin)?.status,
		).toBe(403);
	}
});
