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
