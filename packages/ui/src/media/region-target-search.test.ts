import type { RegionTarget } from "@solid-imager/core/tagging";
import { flush } from "solid-js";
import { expect, it, vi } from "vitest";
import { createRegionTargetSearch } from "./region-target-search";

it("requests the clicked kind with an empty query before Solid flushes", async () => {
	const request = vi.fn(
		async ({ kind }: { kind: RegionTarget["kind"]; query: string }) => [
			{ kind, id: crypto.randomUUID(), name: kind },
		],
	);
	const state = createRegionTargetSearch(request);
	for (const kind of ["ip", "character", "ip", "project"] as const) {
		state.editQuery("old query");
		flush();
		await state.selectKind(kind);
		flush();
		expect(request).toHaveBeenLastCalledWith({ kind, query: "" });
		expect(state.matches().map((item) => item.kind)).toEqual([kind]);
	}
	state.editQuery("new");
	flush();
	await state.search();
	expect(request).toHaveBeenLastCalledWith({ kind: "project", query: "new" });
});

it("ignores late IP matches after switching to projects", async () => {
	const pending = Promise.withResolvers<RegionTarget[]>();
	const state = createRegionTargetSearch(async ({ kind }) =>
		kind === "ip" ? pending.promise : [],
	);
	const first = state.selectKind("ip");
	flush();
	await state.selectKind("project");
	pending.resolve([{ kind: "ip", id: crypto.randomUUID(), name: "arknights" }]);
	await first;
	flush();
	expect(state.matches()).toEqual([]);
});
