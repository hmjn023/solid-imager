import { describe, expect, it, vi } from "vitest";
import {
	createMediaFileResponse,
	createPsdPreviewResponse,
} from "@solid-imager/backend/http/media-file-response";

const fixture = new Blob(["0123456789"], { type: "video/mp4" });

function request(headers: HeadersInit = {}, method = "GET") {
	return new Request("http://localhost/api/sources/source/media", {
		method,
		headers,
	});
}

describe("media file HTTP responses", () => {
	it("streams a complete representation with its MIME type and byte length", async () => {
		const response = createMediaFileResponse(request(), fixture, "video/mp4");
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("video/mp4");
		expect(response.headers.get("Content-Length")).toBe("10");
		expect(response.headers.get("Accept-Ranges")).toBe("bytes");
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(await response.text()).toBe("0123456789");
	});

	const revision = {
		etag: '"fixture-v1"',
	};

	it("revalidates an unversioned original before processing a byte range", () => {
		const response = createMediaFileResponse(
			request({
				"If-None-Match": 'W/"fixture-v1", "other"',
				Range: "bytes=0-3",
			}),
			fixture,
			"video/mp4",
			revision,
		);
		expect(response.status).toBe(304);
		expect(response.body).toBeNull();
		expect(response.headers.get("ETag")).toBe(revision.etag);
		expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
		expect(response.headers.has("Content-Length")).toBe(false);
	});

	it("serves partial bytes only with a matching strong If-Range", async () => {
		const response = createMediaFileResponse(
			request({ "If-Range": revision.etag, Range: "bytes=0-3" }),
			fixture,
			"video/mp4",
			revision,
		);
		expect(response.status).toBe(206);
		expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
		expect(await response.text()).toBe("0123");
		const changed = createMediaFileResponse(
			request({ "If-Range": '"fixture-v0"', Range: "bytes=0-3" }),
			fixture,
			"video/mp4",
			revision,
		);
		expect(changed.status).toBe(200);
		expect(await changed.text()).toBe("0123456789");
	});

	it.each([
		["bytes=0-3", "0123", "bytes 0-3/10"],
		["Bytes=0-3", "0123", "bytes 0-3/10"],
		["bytes=7-", "789", "bytes 7-9/10"],
		["bytes=-3", "789", "bytes 7-9/10"],
		["bytes=7-100", "789", "bytes 7-9/10"],
		["bytes=-100", "0123456789", "bytes 0-9/10"],
	])("serves the requested range %s", async (range, body, contentRange) => {
		const response = createMediaFileResponse(
			request({ Range: range }),
			fixture,
			"video/mp4",
		);
		expect(response.status).toBe(206);
		expect(response.headers.get("Content-Range")).toBe(contentRange);
		expect(response.headers.get("Content-Length")).toBe(String(body.length));
		expect(response.headers.get("Content-Type")).toBe("video/mp4");
		expect(await response.text()).toBe(body);
	});

	it.each(["bytes=10-", "bytes=4-2", "bytes=-0"])(
		"rejects unsatisfiable range %s",
		async (range) => {
			const response = createMediaFileResponse(
				request({ Range: range }),
				fixture,
				"video/mp4",
			);
			expect(response.status).toBe(416);
			expect(response.headers.get("Content-Range")).toBe("bytes */10");
			expect(response.headers.get("Content-Length")).toBe("0");
			expect(await response.text()).toBe("");
		},
	);

	it("rejects a range on an empty file", () => {
		const response = createMediaFileResponse(
			request({ Range: "bytes=0-" }),
			new Blob(),
			"audio/mpeg",
		);
		expect(response.status).toBe(416);
		expect(response.headers.get("Content-Range")).toBe("bytes */0");
	});

	it.each(["items=0-3", "bytes=0-1,4-5", "bytes=invalid", "bytes=-"])(
		"ignores unsupported or malformed range %s",
		async (range) => {
			const response = createMediaFileResponse(
				request({ Range: range }),
				fixture,
				"video/mp4",
			);
			expect(response.status).toBe(200);
			expect(response.headers.has("Content-Range")).toBe(false);
			expect(await response.text()).toBe("0123456789");
		},
	);

	it("sends the complete representation when If-Range cannot be validated", async () => {
		const response = createMediaFileResponse(
			request({ Range: "bytes=0-3", "If-Range": '"old-representation"' }),
			fixture,
			"video/mp4",
		);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("0123456789");
	});

	it("returns representation headers without a body for HEAD", async () => {
		const response = createMediaFileResponse(
			request({ Range: "bytes=0-3" }, "HEAD"),
			fixture,
			"video/mp4",
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Length")).toBe("10");
		expect(response.headers.get("Content-Type")).toBe("video/mp4");
		expect(await response.text()).toBe("");
	});
});

describe("PSD preview caching", () => {
	it.each(["GET", "HEAD"])(
		"revalidates %s before decoding and closes the unused source",
		async (method) => {
			const source = {
				revision: { etag: '"original-1"' },
				close: vi.fn(async () => {}),
			};
			const render = vi.fn(async () => new Blob(["preview"]));
			const initial = await createPsdPreviewResponse(request(), source, render);
			const etag = initial.headers.get("ETag");
			expect(etag).toBeTruthy();
			expect(etag).not.toBe(source.revision.etag);
			expect(initial.headers.get("Cache-Control")).toBe("private, no-cache");
			expect(initial.headers.get("Content-Type")).toBe("image/png");
			expect(await initial.text()).toBe("preview");
			const cached = await createPsdPreviewResponse(
				request(
					{ "If-None-Match": `"other", W/${etag}`, Range: "bytes=0-3" },
					method,
				),
				source,
				render,
			);
			expect(cached.status).toBe(304);
			expect(cached.body).toBeNull();
			expect(cached.headers.get("ETag")).toBe(etag);
			expect(cached.headers.get("Cache-Control")).toBe("private, no-cache");
			expect(source.close).toHaveBeenCalledTimes(1);
			expect(render).toHaveBeenCalledTimes(1);
		},
	);

	it("regenerates the PNG when the source revision changes", async () => {
		const source = {
			revision: { etag: '"original-1"' },
			close: vi.fn(async () => {}),
		};
		const render = vi.fn(async () => new Blob(["preview"]));
		const first = await createPsdPreviewResponse(request(), source, render);
		const etag = first.headers.get("ETag") ?? "";
		source.revision.etag = '"original-2"';
		const updated = await createPsdPreviewResponse(
			request({ "If-None-Match": etag, "If-Range": etag, Range: "bytes=0-3" }),
			source,
			render,
		);
		expect(updated.status).toBe(200);
		expect(updated.headers.get("ETag")).not.toBe(etag);
		expect(await updated.text()).toBe("preview");
		expect(render).toHaveBeenCalledTimes(2);
	});
});
