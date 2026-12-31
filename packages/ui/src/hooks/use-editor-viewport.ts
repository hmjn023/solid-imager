import { createEffect, createSignal } from "solid-js";

// Mobile browsers can shrink just the visual viewport, or the whole layout.
// Keep the editor anchored to the visible area even when the browser pans it.
export function useEditorViewport(
	open: () => boolean,
	options?: { minHeightRem: number },
) {
	const [bounds, setBounds] = createSignal<{
		top: string;
		height: string;
	}>();
	createEffect(open, (active) => {
		if (!active) {
			setBounds(undefined);
			return;
		}
		const viewport = window.visualViewport;
		const initialHeight = window.innerHeight;
		// Anchored filters also run out of room in landscape and with larger text.
		const update = () => {
			const height = viewport?.height ?? window.innerHeight;
			const short =
				options &&
				height <
					options.minHeightRem *
						parseFloat(getComputedStyle(document.documentElement).fontSize);
			const keyboard =
				window.innerWidth < 768 &&
				(height < 550 ||
					Math.max(initialHeight, window.innerHeight) - height > 100);
			const constrained = (viewport?.scale ?? 1) === 1 && (short || keyboard);
			setBounds(
				constrained
					? {
							top: `${viewport?.offsetTop ?? 0}px`,
							height: `${height}px`,
						}
					: undefined,
			);
		};
		update();
		window.addEventListener("resize", update);
		viewport?.addEventListener("resize", update);
		viewport?.addEventListener("scroll", update);
		return () => {
			window.removeEventListener("resize", update);
			viewport?.removeEventListener("resize", update);
			viewport?.removeEventListener("scroll", update);
		};
	});
	return bounds;
}
