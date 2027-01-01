import {
	createEffect,
	createMemo,
	createSignal,
	untrack,
	type Accessor,
} from "solid-js";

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

function handleSkippedTransition(transition: ViewTransition) {
	void transition.ready.catch((error: unknown) => {
		if (!(error instanceof DOMException && error.name === "AbortError"))
			throw error;
	});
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

			// The router awaits updateCallbackDone only. A quick Back can supersede
			// the previous zoom before its ready promise settles.
			if (
				document.activeViewTransition &&
				root.matches(":active-view-transition-type(media-zoom)")
			)
				handleSkippedTransition(document.activeViewTransition);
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
	// Same-key updates (including pagination) are synchronous. Only hold
	// a previous result set while a different key awaits its snapshot.
	const [committedKey, setCommittedKey] = createSignal(untrack(source)?.key);
	const presented = createMemo((previous: ResultSet<T> | undefined) => {
		const next = source();
		if (
			!animate ||
			!previous ||
			!next ||
			previous.key === next.key ||
			next.key === committedKey() ||
			document.visibilityState !== "visible" ||
			matchMedia("(prefers-reduced-motion: reduce)").matches ||
			document.documentElement.matches(
				":active-view-transition-type(media-zoom)",
			) ||
			!document.querySelector("[data-media-results]")
		)
			return next;
		return previous;
	});
	createEffect(source, (next) => {
		const current = untrack(presented);
		if (!next || current === next) {
			setCommittedKey(next?.key);
			return;
		}
		let cancelled = false;
		const transition = document.startViewTransition({
			types: ["media-filter"],
			update: () => {
				if (!cancelled) setCommittedKey(next.key);
			},
		});
		// Superseding a filter or leaving the grid rejects ready even when
		// the update itself succeeded. Keep other transition errors visible.
		handleSkippedTransition(transition);
		return () => {
			cancelled = true;
			transition.skipTransition();
		};
	});
	return presented;
}
