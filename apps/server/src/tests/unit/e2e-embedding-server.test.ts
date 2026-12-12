import { describe, expect, it, vi } from "vitest";
import { createClient } from "@solid-imager/client";
import { aiContract } from "@solid-imager/core/contract";
import { createEmbeddingHandler } from "../e2e/support/embedding-server";

const contract = {
	embeddingImage: aiContract.embeddingImage,
	embeddingText: aiContract.embeddingText,
	offload: aiContract.offload,
};

function fixture() {
	const result = { feature: Array<number>(768).fill(1) };
	const encode = vi.fn(async () => Response.json(result));
	const backend = createClient(contract, { fetch: encode });
	const handle = createEmbeddingHandler(
		new Map([
			["/a/api", backend],
			["/b/api", backend],
		]),
	);
	const client = (worker: string) =>
		createClient(contract, {
			url: `http://localhost/${worker}`,
			fetch: (url, init) => handle(new Request(url, init)),
		});
	return { client, encode, result };
}

describe("EmbeddingGemma E2E fixture", () => {
	it("shares simultaneous image requests by bytes and keeps other inputs distinct", async () => {
		const { client, encode, result } = fixture();
		const image = (worker: string, contents: string) =>
			client(worker).embeddingImage({
				file: new File([contents], `${worker}.png`, { type: "image/png" }),
			});
		expect(await Promise.all([image("a", "one"), image("b", "one")])).toEqual([
			result,
			result,
		]);
		expect(encode).toHaveBeenCalledTimes(1);
		await image("a", "two");
		await client("a").embeddingText({ text: "one" });
		await client("b").embeddingText({ text: "one" });
		expect(encode).toHaveBeenCalledTimes(3);
	});

	it("never caches an error or reuses an embedding from another run", async () => {
		const { client, encode, result } = fixture();
		encode.mockRejectedValueOnce(new Error("failed inference"));
		const input = { text: "query" };
		await expect(client("a").embeddingText(input)).rejects.toThrow();
		expect(await client("b").embeddingText(input)).toEqual(result);
		expect(encode).toHaveBeenCalledTimes(2);
		const fresh = fixture();
		await fresh.client("a").embeddingText(input);
		expect(fresh.encode).toHaveBeenCalledOnce();
		await expect(client("unknown").embeddingText(input)).rejects.toThrow();
		expect(encode).toHaveBeenCalledTimes(2);
	});
});
