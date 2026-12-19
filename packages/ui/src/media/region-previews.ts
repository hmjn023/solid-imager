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
	type Entry = { key: string; revision: number; crop?: Crop | null };
	const cache = new Map<string, Entry>();
	const [attempt, setAttempt] = createSignal(0);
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
		pending = [];
		cache.clear();
	});
	createEffect(
		() => ({
			attempt: attempt(),
			rows: rows().filter((row) => !row.stale),
			transparent: transparent(),
		}),
		(input) => {
			const visible = new Set(input.rows.map((row) => row.id));
			for (const id of cache.keys()) if (!visible.has(id)) cache.delete(id);
			const keep = new Map<string, Crop | null>();
			for (const { id, mediaId, revision, box } of input.rows) {
				const key = JSON.stringify([mediaId, box, input.transparent]);
				const cached = cache.get(id);
				if (cached?.key === key) {
					cached.revision = revision;
					if (cached.crop !== undefined) keep.set(id, cached.crop);
					continue;
				}
				const entry: Entry = { key, revision };
				cache.set(id, entry);
				pending.push(async () => {
					// A metadata change can invalidate an in-flight revision without changing pixels.
					while (cache.get(id) === entry) {
						const requested = entry.revision;
						const crop = await render({
							id,
							mediaId,
							revision: requested,
							transparent: input.transparent,
						}).catch(() => null);
						if (cache.get(id) !== entry) return;
						if (!crop && requested !== entry.revision) continue;
						entry.crop = crop;
						setImages((previous) => new Map(previous).set(id, crop));
						return;
					}
				});
			}
			setImages(keep);
			pump();
		},
	);
	return Object.assign((id: string) => images().get(id), {
		retry(id: string) {
			if (cache.get(id)?.crop !== null) return;
			cache.delete(id);
			setAttempt((n) => n + 1);
		},
	});
}
