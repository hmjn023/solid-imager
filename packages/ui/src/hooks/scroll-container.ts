import type { Accessor } from "solid-js";
import { createEffect, createSignal, onCleanup, untrack } from "solid-js";
import { isServer } from "@solidjs/web";

export function resolveScrollContainer(
	selector: string | undefined,
): HTMLElement | null {
	if (!selector || typeof document === "undefined") return null;
	return document.querySelector<HTMLElement>(selector);
}

/** Scrolls the selected element or the window; returns false when the target is unavailable. */
export function scrollToPosition(
	selector: string | undefined,
	top: number,
): boolean {
	if (selector) {
		const container = resolveScrollContainer(selector);
		if (!container) return false;
		container.scrollTo({ top });
		return true;
	}
	if (typeof window === "undefined") return false;
	window.scrollTo(0, top);
	return true;
}

/** Returns the selected element or window scroll offset, or null when unavailable. */
export function currentScrollPosition(
	selector: string | undefined,
): number | null {
	if (selector) return resolveScrollContainer(selector)?.scrollTop ?? null;
	return typeof window === "undefined" ? null : window.scrollY;
}

type ScrollMetrics = {
	maximum: number;
};

function getScrollMetrics(selector: string | undefined): ScrollMetrics | null {
	if (selector) {
		const container = resolveScrollContainer(selector);
		if (!container) return null;
		return {
			maximum: Math.max(0, container.scrollHeight - container.clientHeight),
		};
	}

	if (typeof window === "undefined" || typeof document === "undefined") {
		return null;
	}

	return {
		maximum: Math.max(
			0,
			document.documentElement.scrollHeight - window.innerHeight,
		),
	};
}

export type ScrollRestorationOptions = {
	/** Identifies the result set whose position is being restored. */
	restoreKey: Accessor<string | undefined>;
	getPosition: (key: string) => number;
	setPosition: (key: string, position: number) => void;
	/** The result grid and its scroll container are ready to measure. */
	isReady: Accessor<boolean>;
	hasNextPage: Accessor<boolean>;
	isFetchingNextPage: Accessor<boolean>;
	fetchNextPage: () => Promise<unknown>;
	scrollContainerSelector?: string;
};

const MAX_RESTORE_PAGE_FETCHES = 100;
const RESTORE_SETTLE_DELAY_MS = 100;
const SCROLL_SAVE_DEBOUNCE_MS = 100;

/**
 * Restores a list's scroll position after its initial pages have rendered.
 *
 * Virtualized grids only expose the height of the pages they have loaded. When
 * the saved position is beyond that height, fetch another page and retry after
 * the grid grows instead of letting the browser clamp the scroll position.
 */
export function useScrollRestoration(
	options: ScrollRestorationOptions,
): Accessor<boolean> {
	const [isRestored, setIsRestored] = createSignal(false);
	let activeKey: string | undefined;
	let cancelled = false;
	let fetchCount = 0;
	let fetchInFlight = false;
	let frameId: number | undefined;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	let scrollSaveTimer: ReturnType<typeof setTimeout> | undefined;
	let restoreGeneration = 0;
	let reconcileFrameId: number | undefined;
	let secondReconcileFrameId: number | undefined;

	const requestRestore = () => {
		if (frameId !== undefined || isServer) return;
		frameId = requestAnimationFrame(() => {
			frameId = undefined;
			void attemptRestore();
		});
	};

	const finishAt = (position: number, maximum: number) => {
		const key = activeKey;
		if (!key || cancelled) return;
		const target = Math.min(Math.max(position, 0), maximum);
		scrollToPosition(options.scrollContainerSelector, target);
		if (target === 0) {
			setIsRestored(true);
			return;
		}

		if (settleTimer !== undefined) clearTimeout(settleTimer);
		settleTimer = setTimeout(() => {
			settleTimer = undefined;
			if (cancelled || !activeKey) return;
			const latestMetrics = getScrollMetrics(options.scrollContainerSelector);
			if (!latestMetrics) {
				requestRestore();
				return;
			}
			scrollToPosition(
				options.scrollContainerSelector,
				Math.min(target, latestMetrics.maximum),
			);
			setIsRestored(true);
		}, RESTORE_SETTLE_DELAY_MS);
	};

	const attemptRestore = async () => {
		const key = activeKey;
		const generation = restoreGeneration;
		if (
			!key ||
			cancelled ||
			isRestored() ||
			settleTimer !== undefined ||
			!options.isReady() ||
			generation !== restoreGeneration
		) {
			return;
		}

		const metrics = getScrollMetrics(options.scrollContainerSelector);
		if (!metrics) {
			requestRestore();
			return;
		}

		const target = Math.max(0, options.getPosition(key));
		if (target <= metrics.maximum + 1) {
			finishAt(target, metrics.maximum);
			return;
		}

		if (!options.hasNextPage() || fetchCount >= MAX_RESTORE_PAGE_FETCHES) {
			finishAt(target, metrics.maximum);
			return;
		}

		if (options.isFetchingNextPage() || fetchInFlight) return;

		fetchCount += 1;
		fetchInFlight = true;
		try {
			await options.fetchNextPage();
		} catch {
			// A failed prefetch should not leave the route permanently blocked.
			if (generation === restoreGeneration) {
				const latestMetrics = getScrollMetrics(options.scrollContainerSelector);
				if (latestMetrics) finishAt(target, latestMetrics.maximum);
			}
		} finally {
			fetchInFlight = false;
			if (!cancelled && !isRestored()) requestRestore();
		}
	};

	const savePosition = (timing: "now" | "after-disposal" = "now") => {
		if (isServer) return;
		if (!isRestored()) return;
		const key = activeKey;
		if (!key) return;
		const position = currentScrollPosition(options.scrollContainerSelector);
		if (position === null) return;
		if (timing === "after-disposal") {
			// Read the outgoing DOM now, but write to shared stores after Solid finishes cleanup.
			queueMicrotask(() => options.setPosition(key, position));
		} else {
			options.setPosition(key, position);
		}
	};

	const scheduleSavePosition = () => {
		if (!isRestored()) return;
		if (scrollSaveTimer !== undefined) clearTimeout(scrollSaveTimer);
		scrollSaveTimer = setTimeout(() => {
			scrollSaveTimer = undefined;
			savePosition();
		}, SCROLL_SAVE_DEBOUNCE_MS);
	};

	createEffect(
		() => {
			const key = options.restoreKey();
			return {
				key,
				hasNextPage: options.hasNextPage(),
				fetching: options.isFetchingNextPage(),
				ready: key ? options.isReady() : false,
			};
		},
		({ key, ready }) => {
			const keyChanged = key !== activeKey;
			if (keyChanged) {
				untrack(savePosition);
				activeKey = key;
				cancelled = false;
				fetchCount = 0;
				if (settleTimer !== undefined) {
					clearTimeout(settleTimer);
					settleTimer = undefined;
				}
				if (scrollSaveTimer !== undefined) {
					clearTimeout(scrollSaveTimer);
					scrollSaveTimer = undefined;
				}
				restoreGeneration += 1;
				setIsRestored(false);
			}

			if (key && ready && (keyChanged || !untrack(isRestored)) && !cancelled) {
				requestRestore();
			}
		},
	);

	createEffect(
		() => options.scrollContainerSelector,
		(selector) => {
			if ("scrollRestoration" in history) {
				history.scrollRestoration = "manual";
			}

			const notifyScrollPosition = () => {
				if (selector) {
					resolveScrollContainer(selector)?.dispatchEvent(new Event("scroll"));
					return;
				}
				window.dispatchEvent(new Event("scroll"));
			};

			const reconcileVirtualizerPosition = () => {
				notifyScrollPosition();
				if (reconcileFrameId !== undefined) {
					cancelAnimationFrame(reconcileFrameId);
				}
				if (secondReconcileFrameId !== undefined) {
					cancelAnimationFrame(secondReconcileFrameId);
				}
				reconcileFrameId = requestAnimationFrame(() => {
					reconcileFrameId = undefined;
					notifyScrollPosition();
					secondReconcileFrameId = requestAnimationFrame(() => {
						secondReconcileFrameId = undefined;
						notifyScrollPosition();
					});
				});
			};

			const scrollContainer = resolveScrollContainer(selector);
			const handleScrollForPersistence = (event: Event) => {
				if (scrollContainer) {
					if (event.target !== scrollContainer) return;
				} else if (
					selector &&
					event.target !== resolveScrollContainer(selector)
				) {
					return;
				}
				scheduleSavePosition();
			};
			const scrollEventTarget =
				scrollContainer ?? (selector ? document : window);
			const useCapture = Boolean(selector && !scrollContainer);
			scrollEventTarget.addEventListener("scroll", handleScrollForPersistence, {
				capture: useCapture,
				passive: true,
			});

			const cancelRestore = () => {
				if (!isRestored()) {
					cancelled = true;
					restoreGeneration += 1;
					if (frameId !== undefined) {
						cancelAnimationFrame(frameId);
						frameId = undefined;
					}
					if (settleTimer !== undefined) {
						clearTimeout(settleTimer);
						settleTimer = undefined;
					}
					// User input takes ownership of the scroll position. Mark the
					// restoration complete so cleanup persists the position they chose
					// instead of treating it as an unfinished restore.
					setIsRestored(true);
					// The virtualizer listens to native scroll events. A user event can
					// cancel restoration before the browser changes scrollTop, leaving
					// its previous (restored) range mounted at the top of the container.
					// Re-notify it now and for the next two frames so it reconciles with
					// the actual scroll position after pending layout work settles.
					reconcileVirtualizerPosition();
				}
			};
			window.addEventListener("pointerdown", cancelRestore, { passive: true });
			window.addEventListener("wheel", cancelRestore, { passive: true });
			window.addEventListener("touchstart", cancelRestore, { passive: true });
			window.addEventListener("keydown", cancelRestore);
			return () => {
				scrollEventTarget.removeEventListener(
					"scroll",
					handleScrollForPersistence,
					useCapture,
				);
				window.removeEventListener("pointerdown", cancelRestore);
				window.removeEventListener("wheel", cancelRestore);
				window.removeEventListener("touchstart", cancelRestore);
				window.removeEventListener("keydown", cancelRestore);
			};
		},
	);

	onCleanup(() => {
		cancelled = true;
		restoreGeneration += 1;
		if (scrollSaveTimer !== undefined) clearTimeout(scrollSaveTimer);
		if (frameId !== undefined) cancelAnimationFrame(frameId);
		if (settleTimer !== undefined) clearTimeout(settleTimer);
		if (reconcileFrameId !== undefined) cancelAnimationFrame(reconcileFrameId);
		if (secondReconcileFrameId !== undefined) {
			cancelAnimationFrame(secondReconcileFrameId);
		}
		savePosition("after-disposal");
	});

	return isRestored;
}
