type ThumbnailRange = { startIndex: number; endIndex: number };

type Thumbnail = {
	row: number;
	span?: () => { first: number; last: number };
	column: number;
	setEnabled: (enabled: boolean) => void;
	enabled: boolean;
	settled: boolean;
};

const FAST_SCROLL_SLOTS = 12;
const SLOW_SCROLL_SLOTS = 6;
const IDLE_PREFETCH_LIMIT = 2;

/** Admits visible thumbnails and drops pending work that fast scrolling has passed. */
export function createScrollThumbnailQueue(maxPending?: number) {
	const thumbnails = new Set<Thumbnail>();
	let lastDirection: "forward" | "backward" = "forward";
	let idleRange: ThumbnailRange | undefined;
	let idlePrefetched = 0;

	const register = (
		row: number,
		column: number,
		enabled: boolean,
		setEnabled: Thumbnail["setEnabled"],
		span?: Thumbnail["span"],
	) => {
		const thumbnail = {
			row,
			span,
			column,
			setEnabled,
			enabled,
			settled: false,
		};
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
			const span = thumbnail.span?.();
			const first = span?.first ?? thumbnail.row;
			const last = span?.last ?? thumbnail.row;
			const visible = last >= range.startIndex && first <= range.endIndex;
			const ahead = first <= nextRow && last >= nextRow;
			if (!visible && !ahead && motion !== "idle" && thumbnail.enabled) {
				thumbnail.enabled = false;
				thumbnail.setEnabled(false);
			}
			if (thumbnail.enabled) {
				pending++;
			} else if (visible) {
				waiting.push(thumbnail);
			} else if (ahead) {
				overscan.push(thumbnail);
			}
		}

		if (motion === "idle" && !pending && !waiting.length) {
			for (const thumbnail of overscan.slice(
				0,
				Math.min(
					IDLE_PREFETCH_LIMIT - idlePrefetched,
					maxPending ?? IDLE_PREFETCH_LIMIT,
				),
			)) {
				thumbnail.enabled = true;
				idlePrefetched++;
				thumbnail.setEnabled(true);
			}
			return;
		}

		let slots =
			motion === "idle"
				? waiting.length
				: (motion === "fast" ? FAST_SCROLL_SLOTS : SLOW_SCROLL_SLOTS) - pending;
		// An idle frame between wheel bursts must not enqueue the whole viewport.
		if (maxPending !== undefined) slots = Math.min(slots, maxPending - pending);
		if (motion === "fast") {
			// A tile on the leading edge is likely to remain visible longest.
			waiting.sort(
				(a, b) =>
					(lastDirection === "backward" ? a.row - b.row : b.row - a.row) ||
					a.column - b.column,
			);
		}
		// Never hold a visible tile for a second frame. Spend spare slots on
		// just the next row so a jump cannot start the entire overscan window.
		if (motion !== "idle") waiting.push(...overscan);
		for (const thumbnail of waiting) {
			if (slots <= 0) break;
			thumbnail.enabled = true;
			thumbnail.setEnabled(true);
			slots--;
		}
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
