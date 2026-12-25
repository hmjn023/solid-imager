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

export function getMediaFileExtension(fileName: string): string | undefined {
	const dotIndex = fileName.lastIndexOf(".");
	if (dotIndex <= 0 || dotIndex === fileName.length - 1) return undefined;
	const ext = fileName.slice(dotIndex + 1).trim();
	if (!ext || ext.length > 8 || /[\s/\\]/.test(ext)) return undefined;
	return ext.toUpperCase();
}

export function getMediaParentDirectory(
	filePath: string,
	fileName: string,
): string | undefined {
	const trimmed = filePath.trim();
	if (!trimmed || trimmed === fileName.trim()) return undefined;
	const slashIndex = Math.max(
		trimmed.lastIndexOf("/"),
		trimmed.lastIndexOf("\\"),
	);
	if (slashIndex < 0) return undefined;
	const directory = trimmed.slice(0, slashIndex).trim();
	if (!directory || directory === "." || directory === fileName.trim()) {
		return undefined;
	}
	return directory;
}

export function getListRowSubtitle(
	media: Pick<Media, "fileName" | "filePath" | "mediaSourceId" | "modifiedAt">,
	options?: { sourceName?: string; locale?: string },
): { text: string; title?: string } {
	const parts: string[] = [];
	const extension = getMediaFileExtension(media.fileName);
	if (extension) parts.push(extension);
	if (options?.sourceName) parts.push(options.sourceName);
	const parentDir = getMediaParentDirectory(media.filePath, media.fileName);
	if (parentDir) {
		parts.push(parentDir);
		return { text: parts.join(" · "), title: media.filePath };
	}
	if (parts.length <= 1 && media.modifiedAt instanceof Date) {
		const timestamp = media.modifiedAt.getTime();
		if (Number.isFinite(timestamp) && timestamp > 0) {
			parts.push(media.modifiedAt.toLocaleDateString(options?.locale));
		}
	}
	return { text: parts.join(" · "), title: undefined };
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
