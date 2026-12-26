import { createRoot, createMemo, createSignal, flush } from "solid-js";
import { it, expect } from "vitest";
import { useMediaCollectionSelection } from "../hooks/use-media-collection-selection";

it("updates only changed tile memberships through range selection and filtering", () => {
	let reads = 0;
	const { dispose, selection, last, setIds } = createRoot((dispose) => {
		const [ids, setIds] = createSignal(["a", "b", "c", "d"]);
		const selection = useMediaCollectionSelection(ids);

		const last = createMemo(() => {
			reads++;
			return selection.isSelected("d");
		});
		return { dispose, selection, last, setIds };
	});
	try {
		flush();
		expect(last()).toBe(false);
		selection.select("a");
		flush();
		const snapshot = selection.selectedIds();
		selection.select("c", "range");
		flush();
		expect(selection.isSelected("b")).toBe(true);
		expect([...snapshot]).toEqual(["a"]);
		expect(last()).toBe(false);
		expect(reads).toBe(1);
		selection.select("d", "toggle");
		flush();
		expect(last()).toBe(true);
		setIds(["a", "d"]);
		flush();
		expect(selection.isSelected("b")).toBe(false);
		expect(last()).toBe(true);
		selection.clear();
		flush();
		expect(last()).toBe(false);
	} finally {
		dispose();
	}
});
