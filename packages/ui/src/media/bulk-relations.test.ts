import { expect, it, vi } from "vitest";
import {
	removalUpdates,
	updateMediaRelations,
	type RelationTarget,
} from "./bulk-relations";

it("applies all kinds across media and retries only the failed association", async () => {
	const targets: RelationTarget[] = [
		{ kind: "characters", id: "c", name: "A" },
		{ kind: "ips", id: "i", name: "B" },
		{ kind: "projects", id: "p", name: "C" },
	];
	const client = {
		media: { getTags: vi.fn(), updatePositiveTags: vi.fn() },
		characters: {
			removeFromMedia: vi.fn(),
			addToMedia: vi.fn().mockResolvedValue(undefined),
		},
		ips: {
			removeFromMedia: vi.fn(),
			addToMedia: vi
				.fn()
				.mockRejectedValueOnce(new Error("offline"))
				.mockResolvedValue(undefined),
		},
		projects: {
			removeFromMedia: vi.fn(),
			addToMedia: vi.fn().mockResolvedValue(undefined),
		},
	};
	const progress = vi.fn();
	const failed = await updateMediaRelations(
		client,
		["one", "two"].map((mediaId) => ({ mediaId, targets })),
		progress,
		"addToMedia",
		new Map(),
	);
	expect(progress).toHaveBeenLastCalledWith(2);
	expect(failed).toEqual([{ mediaId: "one", targets: [targets[1]] }]);
	expect(
		await updateMediaRelations(
			client,
			failed,
			progress,
			"addToMedia",
			new Map(),
		),
	).toEqual([]);
	expect(client.characters.addToMedia).toHaveBeenCalledTimes(2);
	expect(client.projects.addToMedia).toHaveBeenCalledWith({
		mediaId: "two",
		projectId: "p",
	});
	expect(client.projects.addToMedia).toHaveBeenCalledTimes(2);
	expect(client.ips.addToMedia).toHaveBeenLastCalledWith({
		mediaId: "one",
		ipId: "i",
	});
});

it("only unlinks selected pairs, retaining successful removals on retry", async () => {
	const client = {
		media: { getTags: vi.fn(), updatePositiveTags: vi.fn() },
		characters: { addToMedia: vi.fn(), removeFromMedia: vi.fn() },
		ips: {
			addToMedia: vi.fn(),
			removeFromMedia: vi.fn().mockRejectedValueOnce(new Error("offline")),
		},
		projects: { addToMedia: vi.fn(), removeFromMedia: vi.fn() },
	};
	const updates = removalUpdates(
		["one", "two", "other"],
		[
			{ kind: "characters", id: "c", name: "A", mediaIds: new Set(["one"]) },
			{ kind: "ips", id: "i", name: "B", mediaIds: new Set(["one", "two"]) },
			{ kind: "projects", id: "p", name: "C", mediaIds: new Set(["two"]) },
		],
	);
	expect(updates).toHaveLength(2);
	const failed = await updateMediaRelations(
		client,
		updates,
		vi.fn(),
		"removeFromMedia",
		new Map(),
	);
	expect(failed).toHaveLength(1);
	expect(
		await updateMediaRelations(
			client,
			failed,
			vi.fn(),
			"removeFromMedia",
			new Map(),
		),
	).toEqual([]);
	expect(client.characters.removeFromMedia).toHaveBeenCalledExactlyOnceWith({
		mediaId: "one",
		characterId: "c",
	});
	expect(client.projects.removeFromMedia).toHaveBeenCalledExactlyOnceWith({
		mediaId: "two",
		projectId: "p",
	});
	expect(client.ips.removeFromMedia).toHaveBeenCalledTimes(3);
	expect(client.ips.addToMedia).not.toHaveBeenCalled();
});

it("edits positive tags once per media across sources and retries without replaying other links", async () => {
	const first = { id: "one", name: "a" };
	const keep = { id: "keep", name: "keep" };
	const targets: RelationTarget[] = [
		{ kind: "tags", ...first },
		{ kind: "tags", id: "two", name: "b" },
		{ kind: "projects", id: "p", name: "project" },
	];
	const client = {
		media: {
			getTags: vi.fn().mockResolvedValue([
				{ ...first, type: "positive" },
				{ ...keep, type: "positive" },
				{ id: "neg", name: "negative", type: "negative" },
			]),
			updatePositiveTags: vi.fn().mockRejectedValueOnce(new Error("conflict")),
		},
		characters: { addToMedia: vi.fn(), removeFromMedia: vi.fn() },
		ips: { addToMedia: vi.fn(), removeFromMedia: vi.fn() },
		projects: { addToMedia: vi.fn(), removeFromMedia: vi.fn() },
	};
	const sources = new Map([
		["A", "alpha"],
		["B", "beta"],
	]);
	const updates = ["A", "B"].map((mediaId) => ({ mediaId, targets }));
	const failed = await updateMediaRelations(
		client,
		updates,
		vi.fn(),
		"addToMedia",
		sources,
	);
	expect(failed).toEqual([{ mediaId: "A", targets: targets.slice(0, 2) }]);
	expect(client.media.updatePositiveTags).toHaveBeenCalledTimes(2);
	expect(client.media.updatePositiveTags).toHaveBeenCalledWith({
		mediaId: "B",
		mediaSourceId: "beta",
		expected: [first, keep],
		entries: ["a", "keep", "b"].map((name) => ({
			name,
			fromDictionary: false,
		})),
	});
	expect(
		await updateMediaRelations(client, failed, vi.fn(), "addToMedia", sources),
	).toEqual([]);
	expect(client.projects.addToMedia).toHaveBeenCalledTimes(2);
	await updateMediaRelations(
		client,
		[updates[0]],
		vi.fn(),
		"removeFromMedia",
		sources,
	);
	expect(client.media.updatePositiveTags).toHaveBeenLastCalledWith({
		mediaId: "A",
		mediaSourceId: "alpha",
		expected: [first, keep],
		entries: [{ name: "keep", fromDictionary: false }],
	});
});
