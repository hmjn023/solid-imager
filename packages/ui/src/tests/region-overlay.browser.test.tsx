import type { MediaRegion } from "@solid-imager/core/tagging";
import { onSettled } from "solid-js";
import { expect, test, vi } from "vitest";
import {
	RegionOverlay,
	RegionOverlayProvider,
	useRegionOverlay,
} from "../media/region-overlay";
import { renderComponent } from "./render-component";

test("the selected region number passes clicks to the region underneath", async ({
	onTestFinished,
}) => {
	const rows = ["back", "front"].map(
		(id) =>
			({
				id,
				sourceWidth: 100,
				sourceHeight: 100,
				box: { x: 0, y: 0, width: 1, height: 1 },
			}) as MediaRegion,
	);
	const select = vi.fn();
	function OverlappingRegions() {
		const overlay = useRegionOverlay();
		if (!overlay) throw new Error("Missing overlay provider");
		onSettled(() => {
			overlay.setVisible(true);
			return overlay.connect({
				rows: () => rows,
				active: () => "front",
				busy: () => false,
				select,
			});
		});
		return (
			<div class="relative size-64">
				<RegionOverlay />
			</div>
		);
	}
	onTestFinished(
		renderComponent(() => (
			<RegionOverlayProvider>
				<OverlappingRegions />
			</RegionOverlayProvider>
		)),
	);
	const number = '[data-viewer-region="front"] button span';
	await vi.waitFor(() => expect(document.querySelector(number)).toBeVisible());
	const bounds = document.querySelector(number)?.getBoundingClientRect();
	if (!bounds) throw new Error("Missing region number");
	const target = document.elementFromPoint(
		bounds.left + bounds.width / 2,
		bounds.top + bounds.height / 2,
	);
	if (!(target instanceof HTMLElement)) throw new Error("Missing click target");
	target.click();
	expect(select).toHaveBeenCalledWith(rows[0]);
});
