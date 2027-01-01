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
	);
	expect(progress).toHaveBeenLastCalledWith(2);
	expect(failed).toEqual([{ mediaId: "one", targets: [targets[1]] }]);
	expect(
		await updateMediaRelations(client, failed, progress, "addToMedia"),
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
	);
	expect(failed).toHaveLength(1);
	expect(
		await updateMediaRelations(client, failed, vi.fn(), "removeFromMedia"),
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
