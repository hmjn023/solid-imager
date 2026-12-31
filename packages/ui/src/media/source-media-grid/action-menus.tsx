import type { Media } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import type { JSX } from "@solidjs/web";
import type { Accessor } from "solid-js";
import { Show } from "solid-js";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuTrigger,
} from "../../primitives/context-menu";
import {
	DropdownMenu,
	DropdownMenuContent,
} from "../../primitives/dropdown-menu";
import { useOpenOriginalMedia } from "../media-content-access";
import { useCopyMediaImage } from "../media-image-clipboard";
import { useMenuContext } from "../../primitives/menu";
import { findCollectionItemById } from "../../workspace/collection-navigation";
import {
	createMediaMenusController,
	type MediaMenusController,
} from "./action-menu-controller";
import { MediaActionMenuItems } from "./action-menu-items";
import { findMediaFromEventTarget } from "./helpers";
import type { SourceMediaGridProps, SourceMediaViewMode } from "./types";

export { createMediaMenusController, type MediaMenusController };

export function MediaActionMenuTrigger(props: {
	mediaId: Media["id"];
	fileName: string;
	inList?: boolean;
	isOpen: boolean;
	onOpen: MediaMenusController["openActionMenu"];
}) {
	return (
		<button
			aria-label={t("sourceList.actionsForValue", {
				value0: props.fileName,
			})}
			aria-haspopup="menu"
			aria-expanded={props.isOpen ? "true" : "false"}
			class={
				props.inList
					? "flex size-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:size-8"
					: "absolute top-0 right-0 z-20 flex size-11 items-start justify-end p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:focus-visible:ring-inset sm:top-1.5 sm:right-1.5 sm:size-8 sm:items-center sm:justify-center sm:rounded-md sm:border sm:border-border sm:bg-card/90 sm:p-0 sm:text-foreground sm:pointer-fine:opacity-0 sm:pointer-coarse:size-11 sm:shadow-2xs sm:transition-opacity sm:hover:bg-muted sm:focus-visible:opacity-100 sm:group-focus-within/tile:opacity-100 sm:group-hover/tile:opacity-100"
			}
			data-media-action-trigger={props.mediaId}
			data-collection-row-control={props.inList ? "" : undefined}
			onClick={(event) => {
				event.stopPropagation();
				props.onOpen(props.mediaId, event.currentTarget, "first");
			}}
			onKeyDown={(event) => {
				if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
				event.preventDefault();
				props.onOpen(
					props.mediaId,
					event.currentTarget,
					event.key === "ArrowUp" ? "last" : "first",
				);
			}}
			onPointerDown={(event) => {
				if (!props.inList) event.stopPropagation();
			}}
			type="button"
		>
			<span
				class={
					props.inList
						? "contents"
						: "flex size-7 items-center justify-center rounded-full bg-foreground/45 text-background backdrop-blur-xs sm:contents sm:text-foreground"
				}
			>
				<svg
					aria-hidden="true"
					width="14"
					height="14"
					viewBox="0 0 24 24"
					fill="currentColor"
				>
					<circle cx="5" cy="12" r="2" />
					<circle cx="12" cy="12" r="2" />
					<circle cx="19" cy="12" r="2" />
				</svg>
			</span>
		</button>
	);
}

function MediaContextMenuContent(props: {
	children: JSX.Element;
	onShortcut: (event: KeyboardEvent, close: () => void) => void;
}) {
	const menu = useMenuContext();
	return (
		<ContextMenuContent
			class="workspace-theme min-w-56 max-w-80"
			onKeyDown={(event) =>
				props.onShortcut(event, () => {
					void menu.close();
				})
			}
		>
			{props.children}
		</ContextMenuContent>
	);
}

export function MediaCollectionMenus(props: {
	children: JSX.Element;
	collectionRoot: Accessor<HTMLDivElement | undefined>;
	gridProps: SourceMediaGridProps;
	menus: MediaMenusController;
	onPrepareAndOpenMediaDetail: (media: Media) => void;
	viewMode: Accessor<SourceMediaViewMode>;
}) {
	const copyMediaImage = useCopyMediaImage();
	const openOriginalMedia = useOpenOriginalMedia();

	return (
		<>
			<ContextMenu
				onOpenChange={(open) => {
					if (!open) props.menus.clearContextMenuTarget();
				}}
			>
				<ContextMenuTrigger
					aria-label={t("sourceMediaGrid.mediaListActionTarget")}
					as="section"
					class="block min-w-0 w-full"
					onContextMenu={(event) => {
						const media = findMediaFromEventTarget(
							props.gridProps.mediaResults(),
							event.target,
						);
						props.menus.setContextMenuTarget(media);
						if (!media) {
							event.preventDefault();
							event.stopPropagation();
						}
					}}
					onPointerDown={(event) => {
						if (event.button === 2) {
							props.menus.setContextMenuTarget(
								findMediaFromEventTarget(
									props.gridProps.mediaResults(),
									event.target,
								),
							);
						}
					}}
				>
					{props.children}
				</ContextMenuTrigger>
				<MediaContextMenuContent
					onShortcut={props.menus.handleContextMenuKeyDown}
				>
					<Show
						keyed
						fallback={
							<ContextMenuItem disabled>
								{t("actions.selectMedia")}
							</ContextMenuItem>
						}
						when={props.menus.contextMenuMedia()}
					>
						{(media) => (
							<MediaActionMenuItems
								gridProps={props.gridProps}
								hasActions={props.menus.hasActions}
								kind="context"
								media={() => media}
								onCopyMediaImage={copyMediaImage}
								onOpenOriginalMedia={openOriginalMedia}
								onPrepareAndOpenMediaDetail={props.onPrepareAndOpenMediaDetail}
							/>
						)}
					</Show>
				</MediaContextMenuContent>
			</ContextMenu>
			<DropdownMenu
				controller={props.menus.actionMenu}
				onOpenChange={(open, details) => {
					if (open || details.reason !== "outside-press" || !details.event)
						return;
					const event = details.event;
					if ("button" in event && event.button !== 0) return;
					const target = event.composedPath()[0];
					const trigger =
						target instanceof Element
							? target.closest<HTMLButtonElement>("[data-media-action-trigger]")
							: null;
					const mediaId = trigger?.dataset.mediaActionTrigger;
					if (
						!trigger ||
						!mediaId ||
						!props.collectionRoot()?.contains(trigger)
					)
						return;
					// The pointer-modal layer consumes this click. Switch its anchor and
					// payload in place instead of closing the shared menu.
					details.cancel();
					queueMicrotask(() => {
						if (trigger.isConnected)
							props.menus.openActionMenu(mediaId, trigger, "first");
					});
				}}
				placement={props.viewMode() === "list" ? "bottom-end" : "bottom-start"}
			>
				<DropdownMenuContent<Media["id"]>
					class="workspace-theme min-w-56 max-w-80"
					finalFocus={props.menus.restoreActionMenuFocus}
				>
					{(state) => (
						<Show
							when={findCollectionItemById(
								props.gridProps.mediaResults(),
								state.payload,
							)}
						>
							{(media) => (
								<MediaActionMenuItems
									gridProps={props.gridProps}
									hasActions={props.menus.hasActions}
									kind="dropdown"
									media={media}
									onCopyMediaImage={copyMediaImage}
									onOpenOriginalMedia={openOriginalMedia}
									onPrepareAndOpenMediaDetail={
										props.onPrepareAndOpenMediaDetail
									}
								/>
							)}
						</Show>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
		</>
	);
}
