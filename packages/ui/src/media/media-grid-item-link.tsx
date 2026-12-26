import { debounce } from "@solid-primitives/scheduled";
import type { Media } from "@solid-imager/core/media";
import { Link, type RouterHistory, useRouter } from "@tanstack/solid-router";
import {
	children,
	createContext,
	createEffect,
	createMemo,
	type ParentProps,
	Show,
	useContext,
} from "solid-js";
import type { MediaGridLinkProps } from "./media-grid-item";
import {
	createRelatedMediaReturnMarker,
	type MediaContextItem,
} from "./media-context";
import {
	isFineMediaPointer,
	isModifiedSelectionClick,
	isPlainPrimaryClick,
} from "./media-preview-selection";

export { isPlainPrimaryClick } from "./media-preview-selection";

type CollectionLink = {
	click: (event: MouseEvent) => void;
	preload: () => void;
};

const MediaGridLinks = createContext<{
	links: WeakMap<HTMLAnchorElement, CollectionLink>;
	router: ReturnType<typeof useRouter>;
} | null>(null);

export function MediaGridLinkScope(
	props: ParentProps<{ isScrolling: () => boolean }>,
) {
	// Custom tile renderers can use native anchors outside a router.
	const router = useRouter({ warn: false });
	const links = new WeakMap<HTMLAnchorElement, CollectionLink>();
	let pending: HTMLAnchorElement | undefined;
	const preload = debounce((anchor: HTMLAnchorElement) => {
		if (anchor.isConnected && !props.isScrolling())
			links.get(anchor)?.preload();
	}, 50);
	const anchorFor = (target: EventTarget | null) =>
		target instanceof Element
			? target.closest<HTMLAnchorElement>("a[data-media-tile-link]")
			: null;
	const cancelIntent = () => {
		preload.clear();
		pending = undefined;
	};
	const queueIntent = (event: PointerEvent | FocusEvent) => {
		if ("pointerType" in event && event.pointerType === "touch") return;
		const anchor = anchorFor(event.target);
		if (
			!anchor ||
			!links.has(anchor) ||
			anchor === pending ||
			props.isScrolling()
		)
			return;
		cancelIntent();
		pending = anchor;
		preload(anchor);
	};
	const leave = (event: PointerEvent | FocusEvent) => {
		if (
			pending &&
			pending === anchorFor(event.target) &&
			!(
				event.relatedTarget instanceof Node &&
				pending.contains(event.relatedTarget)
			)
		)
			cancelIntent();
	};

	return (
		<MediaGridLinks value={{ links, router }}>
			{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Delegate clicks for native tile anchors. */}
			<div
				class="contents"
				onClick={(event) => {
					const anchor = anchorFor(event.target);
					if (anchor && !event.defaultPrevented)
						links.get(anchor)?.click(event);
				}}
				onPointerOver={queueIntent}
				onPointerOut={leave}
				onFocusIn={queueIntent}
				onFocusOut={leave}
			>
				{props.children}
			</div>
		</MediaGridLinks>
	);
}

export type MediaGridItemLinkProps = {
	children: MediaGridLinkProps["children"];
	linkProps: MediaGridLinkProps;
	media: Pick<Media, "id" | "mediaSourceId">;
	detailHash?: string;
	isBulkSelectMode?: boolean;
	isSelected?: boolean;
	relatedFrom?: MediaContextItem;
	onOpenMediaDetail?: () => void;
	onPrepareMediaDetail?: () => void;
	onPreviewSelect?: () => void;
	onSelectGesture?: (event: MouseEvent | KeyboardEvent) => void;
	onToggleSelect?: () => void;
};

/** Shared link, preview, keyboard, and bulk-selection behavior for media tiles. */
export function MediaGridItemLink(props: MediaGridItemLinkProps) {
	// The control changes between a link and a button. Keep the tile content owned
	// by the item so the same thumbnail survives either branch.
	const tileContent = children(() => props.children);
	let tileRef: HTMLAnchorElement | HTMLButtonElement | undefined;
	const setTileRef = (element: HTMLAnchorElement | HTMLButtonElement) => {
		tileRef = element;
	};
	let pendingFocusRestore = false;

	const isBulkMode = createMemo((previous?: boolean) => {
		const current = Boolean(props.isBulkSelectMode);
		if (
			previous !== undefined &&
			previous !== current &&
			typeof document !== "undefined"
		) {
			pendingFocusRestore = document.activeElement === tileRef;
		}
		return current;
	});

	createEffect(isBulkMode, () => {
		if (!pendingFocusRestore) return;
		pendingFocusRestore = false;
		tileRef?.focus({ preventScroll: true });
	});

	const scope = useContext(MediaGridLinks);
	const links = scope?.links;
	const router = scope?.router;
	const history = router?.history as RouterHistory | undefined;
	const to = "/sources/$mediaSourceId/$mediaId" as const;
	const params = () => ({
		mediaId: props.media.id,
		mediaSourceId: props.media.mediaSourceId,
	});
	const state = () =>
		props.relatedFrom
			? (state: RouterHistory["location"]["state"]) => ({
					...state,
					relatedMediaReturn: props.relatedFrom
						? createRelatedMediaReturnMarker(
								state,
								props.relatedFrom,
								props.media,
							)
						: undefined,
				})
			: undefined;
	const handleClick = (event: MouseEvent) => {
		if (
			props.onSelectGesture &&
			isFineMediaPointer(event) &&
			isModifiedSelectionClick(event)
		) {
			event.preventDefault();
			props.onSelectGesture(event);
			return;
		}
		if (!isPlainPrimaryClick(event)) return;
		if (props.onPreviewSelect && isFineMediaPointer(event)) {
			event.preventDefault();
			props.onPreviewSelect();
			return;
		}
		props.onPrepareMediaDetail?.();
		if (router) {
			event.preventDefault();
			void router.navigate({
				to,
				params: params(),
				...(props.detailHash ? { hash: props.detailHash } : {}),
				state: state(),
			});
		}
	};
	const handleDoubleClick = (event: MouseEvent) => {
		if (
			!isPlainPrimaryClick(event) ||
			!isFineMediaPointer(event) ||
			!props.onOpenMediaDetail
		)
			return;
		event.preventDefault();
		props.onPrepareMediaDetail?.();
		props.onOpenMediaDetail();
	};
	const handleKeyDown = (event: KeyboardEvent) => {
		if (
			event.key === "Enter" &&
			!event.metaKey &&
			!event.ctrlKey &&
			!event.shiftKey &&
			!event.altKey &&
			props.onOpenMediaDetail
		) {
			event.preventDefault();
			props.onPrepareMediaDetail?.();
			props.onOpenMediaDetail();
			return;
		}
		if (
			event.key === " " &&
			!event.altKey &&
			(props.onToggleSelect || props.onPreviewSelect || props.onSelectGesture)
		) {
			event.preventDefault();
			if (event.repeat) return;
			if (
				props.onSelectGesture &&
				(event.shiftKey || event.ctrlKey || event.metaKey)
			) {
				props.onSelectGesture(event);
			} else if (props.onToggleSelect) {
				props.onToggleSelect();
			} else {
				props.onPreviewSelect?.();
			}
		}
	};

	const detailLink = () =>
		router && history && links ? (
			<a
				aria-current={props.linkProps["aria-current"]}
				class={props.linkProps.class}
				data-media-id={props.linkProps["data-media-id"]}
				data-media-tile-link
				href={history.createHref(
					`${router.basepath.replace(/\/$/, "")}${props.linkProps.href}`,
				)}
				onContextMenu={props.linkProps.onContextMenu}
				onDblClick={handleDoubleClick}
				onKeyDown={handleKeyDown}
				ref={(anchor) => {
					setTileRef(anchor);
					links.set(anchor, {
						click: handleClick,
						preload: () => {
							void router
								.preloadRoute({ to, params: params() })
								.catch(() => undefined);
						},
					});
				}}
			>
				{tileContent()}
			</a>
		) : (
			<Link
				preload="intent"
				aria-current={props.linkProps["aria-current"]}
				class={props.linkProps.class}
				data-media-id={props.linkProps["data-media-id"]}
				hash={props.detailHash}
				onClick={handleClick}
				onContextMenu={props.linkProps.onContextMenu}
				onDblClick={handleDoubleClick}
				onKeyDown={handleKeyDown}
				params={params()}
				ref={setTileRef}
				state={state()}
				to={to}
			>
				{tileContent()}
			</Link>
		);

	return (
		<Show fallback={detailLink()} when={isBulkMode()}>
			<button
				aria-pressed={props.isSelected ? "true" : "false"}
				class={props.linkProps.class}
				data-media-id={props.linkProps["data-media-id"]}
				onClick={(event) => {
					event.preventDefault();
					if (props.onSelectGesture && isModifiedSelectionClick(event)) {
						props.onSelectGesture(event);
						return;
					}
					props.onToggleSelect?.();
				}}
				onContextMenu={props.linkProps.onContextMenu}
				ref={setTileRef}
				type="button"
			>
				{tileContent()}
			</button>
		</Show>
	);
}
