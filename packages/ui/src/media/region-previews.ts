import type {
	MediaRegion,
	DetectAndCropResponse,
} from "@solid-imager/core/tagging";
import type { MediaRuntimeClient } from "./media-runtime-context";
import { createEffect, createSignal, createStore, onCleanup } from "solid-js";

type Crop = DetectAndCropResponse["detections"][number];
export function createRegionPreviews(
	rows: () => MediaRegion[],
	transparent: () => boolean,
	render: MediaRuntimeClient["ai"]["renderRegion"],
	enabled: () => boolean = () => true,
) {
	const [versions, setVersions] = createStore<Record<string, number>>({});
	const bump = (ids: readonly string[]) => {
		if (ids.length === 0) return;
		setVersions((draft) => {
			for (const id of ids) {
				draft[id] = (draft[id] ?? 0) + 1;
			}
		});
	};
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
			enabled: enabled(),
			rows: rows()
				.filter((row) => !row.stale)
				.map((row) => ({
					id: row.id,
					mediaId: row.mediaId,
					revision: row.revision,
					box: [row.box.x, row.box.y, row.box.width, row.box.height] as const,
				})),
			transparent: transparent(),
		}),
		(input) => {
			const visible = new Set(input.rows.map((row) => row.id));
			const removed: string[] = [];
			for (const id of cache.keys()) {
				if (!visible.has(id)) {
					cache.delete(id);
					removed.push(id);
				}
			}
			if (removed.length > 0) bump(removed);
			if (!input.enabled) return;
			const reset: string[] = [];
			for (const { id, mediaId, revision, box } of input.rows) {
				const key = JSON.stringify([mediaId, box, input.transparent]);
				const cached = cache.get(id);
				if (cached?.key === key) {
					cached.revision = revision;
					continue;
				}
				const entry: Entry = { key, revision };
				cache.set(id, entry);
				if (cached?.crop !== undefined) reset.push(id);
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
						bump([id]);
						return;
					}
				});
			}
			if (reset.length > 0) bump(reset);
			pump();
		},
	);
	return Object.assign(
		(id: string) => {
			// Subscribe to this region because the crop cache itself is not reactive.
			Reflect.get(versions, id);
			return cache.get(id)?.crop;
		},
		{
			retry(id: string) {
				if (cache.get(id)?.crop !== null) return;
				cache.delete(id);
				setAttempt((n) => n + 1);
			},
		},
	);
}
