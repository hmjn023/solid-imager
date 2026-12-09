import type { Media } from "@solid-imager/core/media";
import { createMenuController } from "@ui-sdk/solid/menu";
import type { Accessor } from "solid-js";
import { createProjection, createSignal, onCleanup, untrack } from "solid-js";
import { findCollectionItemById } from "../../workspace/collection-navigation";
import { hasMediaContextMenuActions } from "./helpers";
import type { SourceMediaGridProps } from "./types";

export function createMediaMenusController(
	gridProps: SourceMediaGridProps,
	collectionRoot: Accessor<HTMLDivElement | undefined>,
	prepareAndOpenMediaDetail: (media: Media) => void,
) {
	const actionMenu = createMenuController<Media["id"]>();
	const [openActionMediaId, setOpenActionMediaId] = createSignal<Media["id"]>();
	const openActionTrigger = createProjection<Record<string, true>>((draft) => {
		const id = openActionMediaId();
		for (const previous of Object.keys(draft)) delete draft[previous];
		if (id) draft[id] = true;
	}, {});
	let activeActionTrigger: HTMLButtonElement | undefined;
	let actionAnchorObserver: MutationObserver | undefined;
	onCleanup(() => actionAnchorObserver?.disconnect());

	const [internalContextMenuMedia, setInternalContextMenuMedia] =
		createSignal<Media>();

	const contextMenuMedia = () => {
		const mediaId =
			internalContextMenuMedia()?.id ??
			gridProps.contextMenuMediaId?.() ??
			null;
		return findCollectionItemById(gridProps.mediaResults(), mediaId);
	};

	const clearContextMenuTarget = () => {
		setInternalContextMenuMedia(undefined);
		gridProps.setContextMenuMediaId?.(null);
	};

	const setContextMenuTarget = (media: Media | undefined) => {
		if (!media) {
			clearContextMenuTarget();
			return;
		}
		const shouldNotifyPreview = internalContextMenuMedia()?.id !== media.id;
		setInternalContextMenuMedia(media);
		gridProps.setContextMenuMediaId?.(media.id);
		if (shouldNotifyPreview) {
			gridProps.onPreviewSelect?.(media);
		}
	};

	const onContextMenuHandler = (media: Media) => {
		return () => {
			setContextMenuTarget(media);
		};
	};

	const handleContextMenuKeyDown = (
		event: KeyboardEvent,
		close: () => void,
	) => {
		if (
			event.defaultPrevented ||
			event.isComposing ||
			event.metaKey ||
			event.ctrlKey ||
			event.altKey ||
			event.shiftKey
		)
			return;
		const media = contextMenuMedia();
		if (!media) return;
		// Enter/Space on a focused menu item retain the menu's native activation.
		const onMenuItem =
			event.target instanceof Element &&
			event.target.closest('[role="menuitem"]');
		const action =
			event.key === "Delete" && gridProps.onDelete
				? () => gridProps.onDelete?.(media.id)
				: !onMenuItem && event.key === " " && gridProps.onToggleSelect
					? () => gridProps.onToggleSelect?.(media.id)
					: !onMenuItem && event.key === "Enter" && gridProps.onOpenMediaDetail
						? () => prepareAndOpenMediaDetail(media)
						: undefined;
		if (!action) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.repeat) return;
		close();
		queueMicrotask(action);
	};

	const openActionMenu = (
		mediaId: Media["id"],
		trigger: HTMLButtonElement,
		event: Event,
		focus: "first" | "last",
	) => {
		if (activeActionTrigger === trigger && actionMenu.isOpen()) {
			actionMenu.close({ event });
			return;
		}
		activeActionTrigger = trigger;
		setOpenActionMediaId(mediaId);
		actionAnchorObserver?.disconnect();
		const root = collectionRoot();
		if (root) {
			actionAnchorObserver = new MutationObserver(() => {
				if (activeActionTrigger === trigger && !trigger.isConnected)
					actionMenu.close();
			});
			actionAnchorObserver.observe(root, { childList: true, subtree: true });
		}
		void actionMenu
			.open({ payload: mediaId, anchor: trigger, event, focus })
			.then(() => {
				if (activeActionTrigger !== trigger || actionMenu.isOpen()) return;
				actionAnchorObserver?.disconnect();
				setOpenActionMediaId(undefined);
			});
	};

	const restoreActionMenuFocus = () =>
		activeActionTrigger?.isConnected
			? activeActionTrigger
			: untrack(collectionRoot);

	const hasActions = (media: Media) =>
		hasMediaContextMenuActions(
			media,
			gridProps,
			gridProps.showOpenInNewTab ?? true,
		);

	return {
		actionMenu,
		openActionTrigger,
		contextMenuMedia,
		clearContextMenuTarget,
		setContextMenuTarget,
		onContextMenuHandler,
		handleContextMenuKeyDown,
		openActionMenu,
		restoreActionMenuFocus,
		hasActions,
	};
}

export type MediaMenusController = ReturnType<
	typeof createMediaMenusController
>;
