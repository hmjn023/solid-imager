import type { RegionTarget } from "@solid-imager/core/tagging";
import { createSignal } from "solid-js";
import type { MediaRuntimeClient } from "./media-runtime-context";

export function createRegionTargetSearch(
	request: MediaRuntimeClient["ai"]["regionTargets"],
	initialKind: RegionTarget["kind"] = "tag",
) {
	const [kind, setKind] = createSignal<RegionTarget["kind"]>(initialKind);
	const [query, setQuery] = createSignal("");
	const [matches, setMatches] = createSignal<RegionTarget[]>([]);
	const [failed, setFailed] = createSignal(false);
	let run = 0;
	async function search(selectedKind = kind(), text = query()) {
		const token = ++run;
		setFailed(false);
		try {
			const results = await request({
				kind: selectedKind,
				query: text,
			});
			if (token === run)
				setMatches(results.filter((item) => item.kind === selectedKind));
		} catch {
			if (token === run) setFailed(true);
		}
	}

	function selectKind(value: RegionTarget["kind"]) {
		setKind(value);
		setQuery("");
		setMatches([]);
		// Signal reads still see the previous selection until Solid flushes.
		return search(value, "");
	}
	function editQuery(value: string) {
		setQuery(value);
		run++;
		setMatches([]);
		setFailed(false);
	}
	return { kind, query, matches, failed, search, selectKind, editQuery };
}
