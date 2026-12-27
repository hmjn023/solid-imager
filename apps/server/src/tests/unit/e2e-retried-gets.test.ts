import { describe, expect, it } from "vitest";
import { RetriedGets } from "../e2e/support/retried-gets";

const abort = "net::ERR_ABORTED";
const url = "http://localhost/api/projects";

function setup() {
	const retries = new RetriedGets();
	retries.allow((target) => target.pathname === "/api/projects");
	function start(address = url, method = "GET") {
		const request = { url: () => address, method: () => method };
		retries.start(request);
		return request;
	}
	return { retries, start };
}

describe("E2E cancellation during a view remount", () => {
	it("requires a successful replacement even after a previous load of the same URL", () => {
		const { retries, start } = setup();
		const previous = start();
		const canceled = start();
		expect(retries.deferAbort(canceled, abort)).toBe(true);
		retries.finish(previous, true);
		expect(retries.unrecovered()).toHaveLength(1);
		const replacement = start();
		expect(retries.unrecovered()).toHaveLength(1);
		retries.finish(replacement, true);
		expect(retries.unrecovered()).toEqual([]);
	});

	it("handles a replacement that finishes before the browser reports the abort", () => {
		const { retries, start } = setup();
		const canceled = start();
		retries.finish(start(), true);
		expect(retries.deferAbort(canceled, abort)).toBe(true);
		expect(retries.unrecovered()).toEqual([]);
	});

	it("rejects a failed retry, a different URL or a write to the same endpoint", () => {
		const { retries, start } = setup();
		retries.deferAbort(start(), abort);
		retries.finish(start(), false);
		retries.finish(start(url + "?page=2"), true);
		retries.finish(start(url, "POST"), true);
		expect(retries.unrecovered()).toEqual([expect.stringContaining(url)]);
	});

	it("does not defer unrelated endpoints, writes or other network errors", () => {
		const { retries, start } = setup();
		expect(retries.deferAbort(start(url + "/other"), abort)).toBe(false);
		expect(retries.deferAbort(start(url, "POST"), abort)).toBe(false);
		expect(retries.deferAbort(start(), "net::ERR_CONNECTION_RESET")).toBe(
			false,
		);
	});
});
