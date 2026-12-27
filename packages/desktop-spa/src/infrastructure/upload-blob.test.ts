import { afterEach, expect, it, vi } from "vitest";
import { fetchUploadBlob } from "./upload-blob";

afterEach(() => {
	vi.unstubAllGlobals();
});

it("imports HTTPS images with CORS and no ambient credentials or referrer", async () => {
	const url = "https://images.example/art.png";
	const request = vi.fn(
		async () =>
			new Response("fixture", { headers: { "content-type": "image/png" } }),
	);
	vi.stubGlobal("fetch", request);
	const blob = await fetchUploadBlob(url);
	expect(request).toHaveBeenCalledWith(url, {
		credentials: "omit",
		referrerPolicy: "no-referrer",
		mode: "cors",
	});
	expect(blob.type).toBe("image/png");
	expect(await blob.text()).toBe("fixture");
});

it("does not upload an error page when a remote image is unavailable", async () => {
	vi.stubGlobal("fetch", async () => new Response("missing", { status: 404 }));
	await expect(
		fetchUploadBlob("https://images.example/missing.png"),
	).rejects.toThrow("404");
});
