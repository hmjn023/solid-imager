type ThumbnailRange = { startIndex: number; endIndex: number };

type Thumbnail = {
	row: number;
	column: number;
	setEnabled: (enabled: boolean) => void;
	enabled: boolean;
	settled: boolean;
	visibleSince?: number;
};

const FAST_SCROLL_SLOTS = 2;
const SLOW_SCROLL_SLOTS = 6;
const IDLE_PREFETCH_LIMIT = 2;

/** Admits visible thumbnails and drops pending work that fast scrolling has passed. */
export function createScrollThumbnailQueue() {
	const thumbnails = new Set<Thumbnail>();
	let frame = 0;
	let lastDirection: "forward" | "backward" = "forward";
	let idleRange: ThumbnailRange | undefined;
	let idlePrefetched = 0;

	const register = (
		row: number,
		column: number,
		enabled: boolean,
		setEnabled: Thumbnail["setEnabled"],
	) => {
		const thumbnail = { row, column, setEnabled, enabled, settled: false };
		thumbnails.add(thumbnail);
		return {
			settle: () => {
				thumbnail.settled = true;
				if (!thumbnail.enabled) {
					thumbnail.enabled = true;
					thumbnail.setEnabled(true);
				}
			},
			remove: () => {
				thumbnails.delete(thumbnail);
			},
		};
	};

	function update(
		range: ThumbnailRange,
		motion: "idle" | "slow" | "fast",
		direction: "forward" | "backward" | null,
	) {
		frame++;
		if (direction) lastDirection = direction;
		if (
			motion !== "idle" ||
			idleRange?.startIndex !== range.startIndex ||
			idleRange.endIndex !== range.endIndex
		) {
			idleRange = motion === "idle" ? range : undefined;
			idlePrefetched = 0;
		}
		const waiting: Thumbnail[] = [];
		const overscan: Thumbnail[] = [];
		const nextRow =
			lastDirection === "backward" ? range.startIndex - 1 : range.endIndex + 1;
		let pending = 0;

		for (const thumbnail of thumbnails) {
			if (thumbnail.settled) continue;
			const visible =
				thumbnail.row >= range.startIndex && thumbnail.row <= range.endIndex;
			if (!visible) {
				thumbnail.visibleSince = undefined;
				if (motion === "fast" && thumbnail.enabled) {
					thumbnail.enabled = false;
					thumbnail.setEnabled(false);
				}
			}
			if (thumbnail.enabled) {
				pending++;
			} else if (visible) {
				thumbnail.visibleSince ??= frame;
				waiting.push(thumbnail);
			} else if (motion === "idle" && thumbnail.row === nextRow) {
				overscan.push(thumbnail);
			}
		}

		if (motion === "idle" && !pending && !waiting.length) {
			for (const thumbnail of overscan.slice(
				0,
				IDLE_PREFETCH_LIMIT - idlePrefetched,
			)) {
				thumbnail.enabled = true;
				idlePrefetched++;
				thumbnail.setEnabled(true);
			}
			return false;
		}

		let slots =
			motion === "idle"
				? waiting.length
				: (motion === "fast" ? FAST_SCROLL_SLOTS : SLOW_SCROLL_SLOTS) - pending;
		if (motion === "fast") {
			// A tile on the leading edge is likely to remain visible longest.
			waiting.sort(
				(a, b) =>
					(direction === "backward" ? a.row - b.row : b.row - a.row) ||
					a.column - b.column,
			);
		}
		let needsAnotherFrame = false;
		for (const thumbnail of waiting) {
			if (slots <= 0) break;
			if (motion === "fast" && thumbnail.visibleSince === frame) {
				needsAnotherFrame = true;
				continue;
			}
			thumbnail.enabled = true;
			thumbnail.setEnabled(true);
			slots--;
		}
		return needsAnotherFrame && slots > 0;
	}

	return { register, update };
}

const FAST_SCROLL_PIXELS_PER_MS = 2.4;

/** Limits the sampling interval so a jump after a pause is still recognized. */
export function isFastThumbnailScroll(distance: number, elapsedMs: number) {
	return (
		distance / Math.min(40, Math.max(16, elapsedMs)) >=
		FAST_SCROLL_PIXELS_PER_MS
	);
}
