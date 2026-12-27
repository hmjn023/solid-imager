import { expect, it, vi } from "vitest";
import { mediaSearchRequestSchema } from "@solid-imager/core/media";
import {
	invalidateLibraryReads,
	readMediaSearch,
} from "@solid-imager/backend/services/library-read-cache";

function request(value: string) {
	return mediaSearchRequestSchema.assert({
		condition: {
			type: "group",
			operator: "and",
			children: [{ type: "criterion", target: "tag", value }],
		},
		pagination: "cursor",
		sort: "date",
		limit: 32,
	});
}

it("shares one pending first page and reloads after it settles", async () => {
	const load = vi.fn(async () => ({ media: [], total: 0 }));
	await Promise.all(
		Array.from({ length: 16 }, () =>
			readMediaSearch(null, request("forest"), load),
		),
	);
	expect(load).toHaveBeenCalledTimes(1);
	await readMediaSearch(null, request("forest"), load);
	expect(load).toHaveBeenCalledTimes(2);
});

it("keeps sources, conditions, sorts and pagination separate", async () => {
	const load = vi.fn(async () => ({ media: [], total: 0 }));
	const params = request("forest");
	const cursor = {
		id: "11111111-1111-4111-8111-111111111111",
		value: null,
		total: 42,
	};
	await Promise.all([
		readMediaSearch("a", params, load),
		readMediaSearch("b", params, load),
		readMediaSearch("a", request("portrait"), load),
		readMediaSearch("a", { ...params, order: "asc" }, load),
		readMediaSearch("a", { ...params, limit: 72 }, load),
		...[1, 2].flatMap(() => [
			readMediaSearch("a", { ...params, cursor }, load),
			readMediaSearch(
				"a",
				{ ...params, pagination: undefined, offset: 10 },
				load,
			),
		]),
	]);
	expect(load).toHaveBeenCalledTimes(9);
});

it("evicts failed loads before a retry", async () => {
	const params = request("absent");
	const load = vi
		.fn(async () => ({ media: [], total: 0 }))
		.mockRejectedValueOnce(new Error("failed"));
	const results = await Promise.allSettled([
		readMediaSearch(null, params, load),
		readMediaSearch(null, params, load),
	]);
	expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
	await expect(readMediaSearch(null, params, load)).resolves.toEqual({
		media: [],
		total: 0,
	});
	expect(load).toHaveBeenCalledTimes(2);
});

it("does not join an older snapshot after library invalidation", async () => {
	const params = request("forest");
	const old = readMediaSearch(null, params, async () => ({
		media: [],
		total: 1,
	}));
	invalidateLibraryReads();
	const current = readMediaSearch(null, params, async () => ({
		media: [],
		total: 2,
	}));
	expect((await old).total).toBe(1);
	expect((await current).total).toBe(2);
});
