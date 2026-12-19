import type { Media } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import type { MediaCollectionSelectionMode } from "../../hooks/use-media-collection-selection";
import { findCollectionItemById } from "../../workspace/collection-navigation";
import type { SourceMediaGridProps } from "./types";

export const LIST_LOAD_MORE_THRESHOLD_PX = 480;
export const LIST_VIRTUALIZATION_THRESHOLD = 100;
export const LIST_ROW_ESTIMATE_PX = 56;
export const LIST_VIRTUAL_OVERSCAN = 8;

export function selectionModeFromEvent(
	event: MouseEvent | KeyboardEvent,
): MediaCollectionSelectionMode {
	const additive = event.metaKey || event.ctrlKey;
	if (event.shiftKey) return additive ? "additive-range" : "range";
	return additive ? "toggle" : "replace";
}

export function isRowClickTarget(
	row: HTMLTableRowElement,
	target: EventTarget | null,
): boolean {
	return (
		target instanceof Element &&
		row.contains(target) &&
		!target.closest("[data-collection-row-control]")
	);
}

export function canFindSimilarMedia(
	media: Media,
	onFindSimilar?: SourceMediaGridProps["onFindSimilar"],
): boolean {
	return (
		onFindSimilar !== undefined &&
		(media.mediaType === "image" || media.mediaType === "video")
	);
}

export function hasMediaContextMenuActions(
	media: Media,
	gridProps: SourceMediaGridProps,
	showOpenInNewTab: boolean,
): boolean {
	return Boolean(
		gridProps.onOpenMediaDetail ||
		showOpenInNewTab ||
		media.mediaType === "image" ||
		canFindSimilarMedia(media, gridProps.onFindSimilar) ||
		gridProps.onToggleSelect ||
		gridProps.onBulkAction ||
		gridProps.onClearSelection ||
		gridProps.onDelete ||
		gridProps.onCopyMove ||
		gridProps.onSyncSingleMedia,
	);
}

export function findMediaFromEventTarget(
	mediaResults: Media[],
	target: EventTarget | null,
): Media | undefined {
	if (!(target instanceof Element)) return undefined;
	const mediaId =
		target.closest<HTMLElement>("[data-media-id]")?.dataset.mediaId;
	return findCollectionItemById(mediaResults, mediaId);
}

export function formatMediaFileSize(bytes: number | null): string {
	if (bytes === null) return "—";
	if (bytes < 1024)
		return t("uploadMediaModal.valueB", { value0: String(bytes) });
	if (bytes < 1024 * 1024)
		return t("uploadMediaModal.valueKB", {
			value0: String((bytes / 1024).toFixed(1)),
		});
	return t("uploadMediaModal.valueMB", {
		value0: String((bytes / (1024 * 1024)).toFixed(1)),
	});
}

export function openMediaDetailInNewTab(
	media: Media,
	detailBasePath?: string,
	onPrepareMediaDetail?: (media: Media) => void,
	detailHash?: string,
): void {
	onPrepareMediaDetail?.(media);
	const normalizedBasePath = (detailBasePath ?? "/sources").replace(/\/$/, "");
	const hash = detailHash ? `#${detailHash}` : "";
	window.open(
		`${normalizedBasePath}/${media.mediaSourceId}/${media.id}${hash}`,
		"_blank",
		"noopener,noreferrer",
	);
}
