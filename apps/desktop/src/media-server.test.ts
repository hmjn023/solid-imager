import { createViewFetch, VIEW_HEADER } from "./media-access";
import type { AppContractClient } from "@solid-imager/core/contract";
import { mediaContentPath, mediaThumbnailPath } from "@solid-imager/core/http";
import { ORPCError } from "@orpc/client";
import { describe, it, vi, expect } from "vitest";
import { createMediaHandler } from "./media-server";

const sourceId = crypto.randomUUID();
const mediaId = crypto.randomUUID();
const content = mediaContentPath(sourceId, mediaId);
const thumbnail = mediaThumbnailPath(sourceId, mediaId, {
	size: 256,
	cacheKey: 123,
});
const base = "http://127.0.0.1:12345/probe";

function setup() {
	const media = {
		getContent: vi.fn<AppContractClient["media"]["getContent"]>(),
		getThumbnail: vi.fn<AppContractClient["media"]["getThumbnail"]>(),
	};
	return { media, handle: createMediaHandler(media, "probe") };
}

describe("Desktop image delivery", () => {
	it("streams only the registered original and passes cancellation to the backend", async () => {
		const { media, handle } = setup();
		const req = new Request(base + content, {
			headers: { origin: "views://mainview" },
		});
		media.getContent.mockResolvedValue({
			status: 200,
			headers: { "content-type": "image/png" },
			body: new Blob(["png"]).stream(),
		});
		const result = await handle(req);
		expect(media.getContent).toHaveBeenCalledWith(
			{ params: { sourceId, mediaId } },
			{ signal: req.signal },
		);
		expect(result.headers.get("access-control-allow-origin")).toBe(
			"views://mainview",
		);
		expect(result.headers.get("x-content-type-options")).toBe("nosniff");
		expect(await result.text()).toBe("png");
	});
	it("forwards thumbnail size, generation and retry status", async () => {
		const { media, handle } = setup();
		media.getThumbnail.mockResolvedValue({
			status: 204,
			headers: { "cache-control": "no-store" },
		});
		const response = await handle(new Request(base + thumbnail));
		expect(media.getThumbnail).toHaveBeenCalledWith(
			{ sourceId, mediaId, size: 256, t: "123" },
			expect.anything(),
		);
		expect(response.status).toBe(204);
		expect(response.body).toBeNull();
	});
	it("rejects unknown tokens, paths, origins, methods and sizes before reading", async () => {
		const { media, handle } = setup();
		for (const request of [
			new Request(base + "wrong" + content),
			new Request(base + "/api/config"),
			new Request(base + content + "x"),
			new Request(base + content.replace(mediaId, "invalid")),
			new Request(base + content, { method: "POST" }),
			new Request(base + content, {
				headers: { origin: "https://example.com" },
			}),
			new Request(base + thumbnail.replace("size=256", "size=1000")),
		])
			expect((await handle(request)).ok).toBe(false);
		expect(media.getContent).not.toHaveBeenCalled();
		expect(media.getThumbnail).not.toHaveBeenCalled();
	});
	it("cancels non-images and conceals backend error details", async () => {
		const { media, handle } = setup();
		const cancel = vi.fn();
		media.getContent
			.mockResolvedValueOnce({
				status: 200,
				headers: { "content-type": "text/html" },
				body: new ReadableStream({ cancel }),
			})
			.mockRejectedValueOnce(
				new ORPCError("NOT_FOUND", { message: "private path" }),
			);
		expect((await handle(new Request(base + content))).status).toBe(415);
		expect(cancel).toHaveBeenCalledOnce();
		const missing = await handle(new Request(base + content));
		expect(missing.status).toBe(404);
		expect(await missing.text()).toBe("");
	});
});

it("streams video ranges and restricts transfer requests and preflight to the WebView", async () => {
	const { media } = setup();
	const transfer = vi.fn(async () => new Response("ok"));
	const handle = createMediaHandler(media, "probe", transfer);
	const origin = "views://mainview";
	const upload = base + "/api/sources/" + sourceId + "/media";
	expect(
		(
			await handle(
				new Request(upload, { method: "OPTIONS", headers: { origin } }),
			)
		).headers.get("access-control-allow-origin"),
	).toBe(origin);
	for (const url of [upload, upload.replace("probe", "bogus")])
		expect(
			(
				await handle(
					new Request(url, {
						method: "POST",
						headers: { origin: "https://example.com" },
					}),
				)
			).status,
		).toBe(403);
	expect(
		(
			await handle(
				new Request(upload.replace("probe", "bogus"), {
					method: "POST",
					headers: { origin },
				}),
			)
		).status,
	).toBe(404);
	expect(transfer).not.toHaveBeenCalled();
	expect(
		await (
			await handle(new Request(upload, { method: "POST", headers: { origin } }))
		).text(),
	).toBe("ok");
	media.getContent.mockResolvedValue({
		status: 206,
		headers: { "content-type": "video/mp4", "content-range": "bytes 0-1/4" },
		body: new Blob(["ab"]).stream(),
	});
	const response = await handle(
		new Request(base + content, { headers: { origin, range: "bytes=0-1" } }),
	);
	expect(response.status).toBe(206);
	expect(await response.text()).toBe("ab");
	expect(media.getContent.mock.calls[0][0].headers?.range).toBe("bytes=0-1");
});

it("requires the CEF credential on opaque requests and strips it before forwarding", async () => {
	const { media, handle: native } = setup();
	const forward = vi.fn(
		async (request: Request) => new Response(await request.text()),
	);
	const handler = createMediaHandler(
		media,
		"probe",
		undefined,
		forward,
		"session",
	);
	const url = base + "/remote/server/api/media/search";
	const post = (key: string, origin = "null") =>
		new Request(url, {
			method: "POST",
			headers: { origin, [VIEW_HEADER]: key },
			body: "query",
		});
	expect((await native(post("session"))).status).toBe(403);
	for (const req of [
		post(""),
		post("old"),
		post("session", "https://example.com"),
	])
		expect((await handler(req)).status).toBe(403);
	const preflight = await handler(
		new Request(url, { method: "OPTIONS", headers: { origin: "null" } }),
	);
	expect(preflight.headers.get("access-control-allow-headers")).toContain(
		VIEW_HEADER,
	);
	expect(forward).not.toHaveBeenCalled();
	const response = await handler(post("session"));
	expect(await response.text()).toBe("query");
	expect(forward.mock.calls[0][0].headers.has(VIEW_HEADER)).toBe(false);
	expect(response.headers.get("access-control-allow-origin")).toBe("null");
});

it("adds the CEF key only inside the current proxy path and never follows redirects with it", async () => {
	const send = vi.fn(
		async (_input: RequestInfo | URL, _init?: RequestInit) =>
			new Response(null),
	);
	vi.stubGlobal("fetch", send);
	vi.stubGlobal("location", { href: "views://mainview/index.html" });
	try {
		const viewFetch = createViewFetch(
			Promise.resolve({ base, cefKey: "session" }),
		);
		await viewFetch(
			new Request(base + "/api/items", { headers: { accept: "text/plain" } }),
		);
		const init = send.mock.calls[0][1];
		expect(init?.redirect).toBe("error");
		expect(new Headers(init?.headers).get(VIEW_HEADER)).toBe("session");
		expect(new Headers(init?.headers).get("accept")).toBe("text/plain");
		for (const target of [
			"https://example.com/image",
			base + "x/api/items",
			base + "/../elsewhere",
		]) {
			await viewFetch(target);
			expect(send).toHaveBeenLastCalledWith(target, undefined);
		}
	} finally {
		vi.unstubAllGlobals();
	}
});
