import { expect, it, vi } from "vitest";
import { addMediaRelations, type RelationTarget } from "./bulk-relations";

it("applies all kinds across media and retries only the failed association", async () => {
	const targets: RelationTarget[] = [
		{ kind: "characters", id: "c", name: "A" },
		{ kind: "ips", id: "i", name: "B" },
		{ kind: "projects", id: "p", name: "C" },
	];
	const client = {
		characters: { addToMedia: vi.fn().mockResolvedValue(undefined) },
		ips: {
			addToMedia: vi
				.fn()
				.mockRejectedValueOnce(new Error("offline"))
				.mockResolvedValue(undefined),
		},
		projects: { addToMedia: vi.fn().mockResolvedValue(undefined) },
	};
	const progress = vi.fn();
	const failed = await addMediaRelations(
		client,
		["one", "two"].map((mediaId) => ({ mediaId, targets })),
		progress,
	);
	expect(progress).toHaveBeenLastCalledWith(2);
	expect(failed).toEqual([{ mediaId: "one", targets: [targets[1]] }]);
	expect(await addMediaRelations(client, failed, progress)).toEqual([]);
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
