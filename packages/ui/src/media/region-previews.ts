import type {
	MediaRegion,
	DetectAndCropResponse,
} from "@solid-imager/core/tagging";
import type { MediaRuntimeClient } from "./media-runtime-context";
import { createSignal, createEffect, onCleanup } from "solid-js";

type Crop = DetectAndCropResponse["detections"][number];
export function createRegionPreviews(
	rows: () => MediaRegion[],
	transparent: () => boolean,
	render: MediaRuntimeClient["ai"]["renderRegion"],
) {
	const [images, setImages] = createSignal(new Map<string, Crop | null>());
	const cache = new Map<string, { key: string; crop: Crop }>();
	let generation = 0;
	let running = 0;
	let pending: Array<() => Promise<void>> = [];
	function pump() {
		while (running < 2 && pending.length) {
			const next = pending.shift();
			if (!next) return;
			running++;
			void next().finally(() => {
				running--;
				pump();
			});
		}
	}
	onCleanup(() => {
		generation++;
		pending = [];
		cache.clear();
	});
	createEffect(
		() => ({
			rows: rows().filter((row) => !row.stale),
			transparent: transparent(),
		}),
		(input) => {
			const token = ++generation;
			const keep = new Map<string, Crop | null>();
			pending = [];
			// Metadata and tag revisions do not change the pixels of a current region.
			for (const { id, mediaId, revision, box } of input.rows) {
				const key = JSON.stringify([mediaId, box, input.transparent]);
				const cached = cache.get(id);
				if (cached?.key === key) {
					keep.set(id, cached.crop);
					continue;
				}
				pending.push(async () => {
					const crop = await render({
						id,
						mediaId,
						revision,
						transparent: input.transparent,
					}).catch(() => null);
					if (token !== generation) return;
					if (crop) cache.set(id, { key, crop });
					setImages((previous) => new Map(previous).set(id, crop));
				});
			}
			for (const id of cache.keys()) if (!keep.has(id)) cache.delete(id);
			setImages(keep);
			pump();
		},
	);
	return (id: string) => images().get(id);
}
