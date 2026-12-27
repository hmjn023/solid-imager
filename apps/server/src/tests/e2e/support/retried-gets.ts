import type { Request } from "@playwright/test";

type ReadRequest = Pick<Request, "method" | "url">;

// Keep insertion order: a slow, older response must not excuse a later abort.
export class RetriedGets {
	private readonly requests = new Map<
		ReadRequest,
		"pending" | "aborted" | "finished"
	>();
	private readonly routes: Array<(url: URL) => boolean> = [];

	allow(route: (url: URL) => boolean) {
		this.routes.push(route);
	}

	start(request: ReadRequest) {
		if (this.routes.length === 0 || request.method() !== "GET") return;
		const url = new URL(request.url());
		if (this.routes.some((matches) => matches(url)))
			this.requests.set(request, "pending");
	}

	deferAbort(request: ReadRequest, error: string | null) {
		if (error !== "net::ERR_ABORTED" || !this.requests.has(request))
			return false;
		this.requests.set(request, "aborted");
		return true;
	}

	finish(request: ReadRequest, ok: boolean) {
		if (ok && this.requests.has(request))
			this.requests.set(request, "finished");
	}

	unrecovered() {
		const successful = new Set<string>();
		const failures: string[] = [];
		for (const [request, state] of [...this.requests].reverse()) {
			const url = request.url();
			if (state === "finished") successful.add(url);
			if (state === "aborted" && !successful.has(url))
				failures.push(
					`request failed: ${url} net::ERR_ABORTED (no successful retry)`,
				);
		}
		return failures;
	}
}
