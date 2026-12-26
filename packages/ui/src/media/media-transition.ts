import { createEffect, createSignal, untrack, type Accessor } from "solid-js";

function supportsMediaMotion() {
	return (
		typeof document !== "undefined" &&
		typeof document.startViewTransition === "function" &&
		CSS.supports("selector(:active-view-transition-type(media-zoom))")
	);
}

// Only the active image gets a snapshot, even in a large virtualized collection.
const detail = /^\/sources\/[^/]+\/([\w-]+)\/?$/;
const collection = /^\/(?:search|sources\/[^/]+)\/?$/;

export function thumbnailTransitionName(id: string) {
	return `var(--media-${id}, none)`;
}

export function mediaViewTransition() {
	// Older routers/browsers would otherwise run the default fade on every route.
	if (!supportsMediaMotion()) return false;
	let active: string | undefined;
	return {
		types({
			fromLocation,
			toLocation,
		}: {
			fromLocation?: { pathname: string };
			toLocation: { pathname: string };
		}): string[] | false {
			const root = document.documentElement;
			if (active) root.style.removeProperty(active);
			active = undefined;
			if (
				!fromLocation ||
				matchMedia("(prefers-reduced-motion: reduce)").matches
			)
				return false;
			const from = fromLocation.pathname;
			const to = toLocation.pathname;
			const opening = collection.test(from);
			const id = opening
				? detail.exec(to)?.[1]
				: collection.test(to)
					? detail.exec(from)?.[1]
					: undefined;
			if (!id) return false;
			if (opening) {
				const image = document.querySelector<HTMLImageElement>(
					`[data-media-results] [data-motion-image="${id}"] img`,
				);
				if (!image?.naturalWidth) return false;
			} else if (!document.querySelector("[data-media-viewer] img"))
				return false;

			active = `--media-${id}`;
			root.style.setProperty(active, "media-preview");
			return ["media-zoom"];
		},
	};
}

// Only replace the displayed collection inside the snapshot. Fetching, pagination
// and updates to an already visible result set keep their normal timing.
type ResultSet<T> = { key: string; data: T };
export function createPresentedResults<T>(
	source: Accessor<ResultSet<T> | undefined>,
) {
	// Keep the reactive graph identical during SSR and hydration. Skipping this
	// signal on the server shifts hydration keys for the search grid.
	const animate = supportsMediaMotion();
	const [presented, setPresented] = createSignal<ResultSet<T> | undefined>(
		untrack(source),
	);
	createEffect(source, (next) => {
		const current = untrack(presented);
		if (
			!animate ||
			!current ||
			!next ||
			current.key === next.key ||
			document.visibilityState !== "visible" ||
			matchMedia("(prefers-reduced-motion: reduce)").matches ||
			!document.querySelector("[data-media-results]")
		) {
			setPresented(() => next);
			return;
		}
		let cancelled = false;
		const transition = document.startViewTransition({
			types: ["media-filter"],
			update: () => {
				if (!cancelled) setPresented(() => next);
			},
		});
		return () => {
			cancelled = true;
			transition.skipTransition();
		};
	});
	return presented;
}
