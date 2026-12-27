import { describe, expect, it } from "vitest";
import { canSendWriteRequest } from "~/infrastructure/api/public-origin";

describe("desktop API origin", () => {
	const server = "http://127.0.0.1:3000";
	function allowed(origin: string, site?: string) {
		const headers = new Headers({ origin });
		if (site) headers.set("sec-fetch-site", site);
		return canSendWriteRequest(
			new Request(server + "/api/media/search", { method: "POST", headers }),
			server,
		);
	}
	it("rejects the retired native origin", () => {
		expect(allowed("tauri://localhost")).toBe(false);
	});
	it("keeps browser cross-site requests and lookalike origins blocked", () => {
		expect(allowed("tauri://localhost", "cross-site")).toBe(false);
		expect(allowed("tauri://localhost", "same-site")).toBe(false);
		expect(allowed("tauri://localhost.example")).toBe(false);
		expect(allowed("http://tauri.localhost")).toBe(false);
		expect(allowed("null")).toBe(false);
		expect(allowed("https://other.example")).toBe(false);
		expect(allowed(server, "same-origin")).toBe(true);
	});
});
