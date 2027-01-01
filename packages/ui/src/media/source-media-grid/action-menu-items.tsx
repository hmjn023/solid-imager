import Images from "@lucide/solid/icons/images";
import Bookmark from "@lucide/solid/icons/bookmark";
import { GenerationMenuContext } from "../media-runtime-context";
import Copy from "@lucide/solid/icons/copy";
import ExternalLink from "@lucide/solid/icons/external-link";
import FolderInput from "@lucide/solid/icons/folder-input";
import ListChecks from "@lucide/solid/icons/list-checks";
import SquareCheck from "@lucide/solid/icons/square-check";
import X from "@lucide/solid/icons/x";
import type { Media } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import type { JSX } from "@solidjs/web";
import type { Accessor } from "solid-js";
import { Show, useContext } from "solid-js";
import {
	ContextMenuGroup,
	ContextMenuGroupLabel,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuShortcut,
} from "../../primitives/context-menu";
import {
	DropdownMenuGroup,
	DropdownMenuGroupLabel,
	DropdownMenuItem,
	DropdownMenuSeparator,
} from "../../primitives/dropdown-menu";
import { FileText, RefreshCw, ScanSearch, Trash2 } from "../../workspace/icons";
import { canFindSimilarMedia, openMediaDetailInNewTab } from "./helpers";
import type { SourceMediaGridProps } from "./types";

export function MediaActionMenuItems(props: {
	media: Accessor<Media>;
	kind: "context" | "dropdown";
	gridProps: SourceMediaGridProps;
	hasActions: (media: Media) => boolean;
	onPrepareAndOpenMediaDetail: (media: Media) => void;
	onCopyMediaImage: (media: Media) => void | Promise<void>;
	onOpenOriginalMedia: (media: Media) => void;
}) {
	const openGeneration = useContext(GenerationMenuContext);
	const showOpenInNewTab = () => props.gridProps.showOpenInNewTab ?? true;
	const Item = (itemProps: {
		children: JSX.Element;
		destructive?: boolean;
		action?: "copy" | "move" | "delete";
		onSelect: () => void;
	}) =>
		props.kind === "context" ? (
			itemProps.destructive ? (
				<ContextMenuItem
					data-media-action={itemProps.action}
					class="text-destructive focus:text-destructive"
					onSelect={itemProps.onSelect}
				>
					{itemProps.children}
				</ContextMenuItem>
			) : (
				<ContextMenuItem
					data-media-action={itemProps.action}
					onSelect={itemProps.onSelect}
				>
					{itemProps.children}
				</ContextMenuItem>
			)
		) : itemProps.destructive ? (
			<DropdownMenuItem
				class="text-destructive focus:text-destructive"
				onSelect={itemProps.onSelect}
			>
				{itemProps.children}
			</DropdownMenuItem>
		) : (
			<DropdownMenuItem onSelect={itemProps.onSelect}>
				{itemProps.children}
			</DropdownMenuItem>
		);
	const Separator = () =>
		props.kind === "context" ? (
			<ContextMenuSeparator />
		) : (
			<DropdownMenuSeparator />
		);
	const Group = (groupProps: { children: JSX.Element }) =>
		props.kind === "context" ? (
			<ContextMenuGroup>{groupProps.children}</ContextMenuGroup>
		) : (
			<DropdownMenuGroup>{groupProps.children}</DropdownMenuGroup>
		);
	const GroupLabel = (labelProps: { children: JSX.Element; title?: string }) =>
		props.kind === "context" ? (
			<ContextMenuGroupLabel
				class="max-w-72 truncate text-muted-foreground"
				title={labelProps.title}
			>
				{labelProps.children}
			</ContextMenuGroupLabel>
		) : (
			<DropdownMenuGroupLabel
				class="max-w-72 truncate text-muted-foreground"
				title={labelProps.title}
			>
				{labelProps.children}
			</DropdownMenuGroupLabel>
		);

	return (
		<Group>
			<GroupLabel title={props.media().fileName}>
				{props.media().fileName}
			</GroupLabel>
			<Separator />
			<Show when={!props.hasActions(props.media())}>
				<Show
					fallback={
						<DropdownMenuItem disabled>
							{t("sourceMediaGrid.noActionsAvailable")}
						</DropdownMenuItem>
					}
					when={props.kind === "context"}
				>
					<ContextMenuItem disabled>
						{t("sourceMediaGrid.noActionsAvailable")}
					</ContextMenuItem>
				</Show>
			</Show>
			<Show when={props.gridProps.onOpenMediaDetail}>
				<Item onSelect={() => props.onPrepareAndOpenMediaDetail(props.media())}>
					<FileText aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("collectionInspector.openDetails")}
					<Show when={props.kind === "context"}>
						<ContextMenuShortcut>
							{t("sourceMediaGrid.enter")}
						</ContextMenuShortcut>
					</Show>
				</Item>
			</Show>
			<Show when={showOpenInNewTab() && props.gridProps.onOpenMediaDetail}>
				<Item
					onSelect={() =>
						openMediaDetailInNewTab(
							props.media(),
							props.gridProps.detailBasePath,
							props.gridProps.onPrepareMediaDetail,
							props.gridProps.getDetailHash?.(props.media().id),
						)
					}
				>
					<ExternalLink aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("sourceMediaGrid.openInANewTab")}
				</Item>
			</Show>
			<Show when={showOpenInNewTab()}>
				<Item onSelect={() => props.onOpenOriginalMedia(props.media())}>
					<ExternalLink aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("actions.openOriginalInNewTab")}
				</Item>
			</Show>
			<Show when={props.media().mediaType === "image"}>
				<Item onSelect={() => void props.onCopyMediaImage(props.media())}>
					<Copy aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("actions.copyImage")}
				</Item>
			</Show>
			<Show
				when={canFindSimilarMedia(props.media(), props.gridProps.onFindSimilar)}
			>
				<Item
					onSelect={() =>
						props.gridProps.onFindSimilar?.(props.media(), "ccip")
					}
				>
					<ScanSearch aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("sourceMediaGrid.similaritySearch")}
				</Item>
				<Item
					onSelect={() =>
						props.gridProps.onFindSimilar?.(props.media(), "embeddinggemma2")
					}
				>
					<ScanSearch aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("sourceMediaGrid.similaritySearchEmbeddingGemma2")}
				</Item>
			</Show>
			<Show
				when={
					openGeneration &&
					!props.gridProps.isBulkSelectMode?.() &&
					props.media().mediaType === "image"
				}
			>
				<Separator />
				<Item onSelect={() => openGeneration?.({ media: props.media() })}>
					<Bookmark aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("generation.registerPreset")}
				</Item>
				<Separator />
			</Show>
			<Show when={props.gridProps.onToggleSelect}>
				<Item
					onSelect={() => props.gridProps.onToggleSelect?.(props.media().id)}
				>
					<SquareCheck aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{props.gridProps.isBulkSelectMode?.() &&
					props.gridProps.isSelected?.(props.media().id)
						? t("actions.clearSelection")
						: t("jobsScreen.select")}
					<Show when={props.kind === "context"}>
						<ContextMenuShortcut>
							{t("sourceMediaGrid.space")}
						</ContextMenuShortcut>
					</Show>
				</Item>
			</Show>
			<Show
				when={
					props.gridProps.isBulkSelectMode?.() &&
					(props.gridProps.selectedCount?.() ?? 0) > 0 &&
					(props.gridProps.onBulkAction || props.gridProps.onClearSelection)
				}
			>
				<Show when={props.gridProps.onMerge}>
					<Item onSelect={() => props.gridProps.onMerge?.()}>
						<Images aria-hidden="true" class="mr-2 shrink-0" size={14} />
						{t("merge.title")}
					</Item>
				</Show>
				<Show when={props.gridProps.onBulkAction}>
					<Item onSelect={() => props.gridProps.onBulkAction?.()}>
						<ListChecks aria-hidden="true" class="mr-2 shrink-0" size={14} />
						{t("sourceMediaGrid.runBulkAction")}
						{props.gridProps.selectedCount?.()}
						{t("sourceMediaGrid.selected")}
					</Item>
				</Show>
				<Show when={props.gridProps.onClearSelection}>
					<Item onSelect={() => props.gridProps.onClearSelection?.()}>
						<X aria-hidden="true" class="mr-2 shrink-0" size={14} />
						{t("actions.clearSelection")}
					</Item>
				</Show>
			</Show>
			<Show when={props.gridProps.onDelete}>
				<Separator />
				<Item
					action="delete"
					destructive
					onSelect={() => props.gridProps.onDelete?.(props.media().id)}
				>
					<Trash2 aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("actions.delete")}
					<Show when={props.kind === "context"}>
						<ContextMenuShortcut>{t("keys.delete")}</ContextMenuShortcut>
					</Show>
				</Item>
			</Show>
			<Show when={props.gridProps.onCopyMove}>
				<Separator />
				<Item
					action="copy"
					onSelect={() =>
						props.gridProps.onCopyMove?.(props.media().id, "copy")
					}
				>
					<Copy aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("sourceMediaGrid.copyToAnotherSource")}
				</Item>
				<Item
					action="move"
					onSelect={() =>
						props.gridProps.onCopyMove?.(props.media().id, "move")
					}
				>
					<FolderInput aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("sourceMediaGrid.moveToAnotherSource")}
				</Item>
			</Show>
			<Show when={props.gridProps.onSyncSingleMedia}>
				<Separator />
				<Item
					onSelect={() => props.gridProps.onSyncSingleMedia?.(props.media().id)}
				>
					<RefreshCw aria-hidden="true" class="mr-2 shrink-0" size={14} />
					{t("sourceMediaGrid.syncMetadataReprocess")}
				</Item>
			</Show>
		</Group>
	);
}
