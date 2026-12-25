import {
	type Media,
	mediaIdSchema,
	mediaSourceIdSchema,
} from "@solid-imager/core/media";
import { type } from "arktype";
import {
	readUiStorageValue,
	removeUiStorageValue,
	UI_STORAGE_KEYS,
} from "../shared/ui-storage";

const MAX_CONTEXT_ITEMS = 500;

export type MediaContextItem = Pick<Media, "id" | "mediaSourceId">;

export type StoredMediaContext = {
	items: MediaContextItem[];
	returnPath: string;
	returnHistoryIndex?: number;
	updatedAt: number;
};

type RelatedMediaReturnMarker = {
	mediaId: string;
	mediaSourceId: string;
	historyIndex: number;
	returnPath: string;
	returnHistoryIndex: number;
	contextUpdatedAt: number;
};

/** Only traverse multiple entries when this exact detail belongs to a related-image chain. */
export function getMediaReturnHistoryDelta(
	context: StoredMediaContext | null,
	returnPath: string,
	historyState: unknown,
	media: MediaContextItem,
): number | undefined {
	if (
		!context ||
		context.returnPath !== returnPath ||
		context.returnHistoryIndex === undefined ||
		!isRecord(historyState) ||
		typeof historyState.__TSR_index !== "number" ||
		!Number.isInteger(historyState.__TSR_index)
	) {
		return undefined;
	}
	const currentIndex = historyState.__TSR_index;
	const delta = context.returnHistoryIndex - currentIndex;
	if (delta === -1) return delta;
	const marker = historyState.relatedMediaReturn;
	if (
		delta < -1 &&
		isRecord(marker) &&
		marker.mediaId === media.id &&
		marker.mediaSourceId === media.mediaSourceId &&
		marker.historyIndex === currentIndex &&
		marker.returnPath === returnPath &&
		marker.returnHistoryIndex === context.returnHistoryIndex &&
		marker.contextUpdatedAt === context.updatedAt
	) {
		return delta;
	}
	return undefined;
}

/** Carry collection history only from an adjacent detail or a verified related-image chain. */
export function createRelatedMediaReturnMarker(
	historyState: unknown,
	currentMedia: MediaContextItem,
	nextMedia: MediaContextItem,
	replace = false,
): RelatedMediaReturnMarker | undefined {
	const context = readMediaContext();
	const returnPath = readMediaReturnPath();
	if (
		!context ||
		!returnPath ||
		context.returnHistoryIndex === undefined ||
		!isRecord(historyState) ||
		typeof historyState.__TSR_index !== "number" ||
		getMediaReturnHistoryDelta(
			context,
			returnPath,
			historyState,
			currentMedia,
		) === undefined
	) {
		return undefined;
	}
	return {
		mediaId: nextMedia.id,
		mediaSourceId: nextMedia.mediaSourceId,
		historyIndex: historyState.__TSR_index + (replace ? 0 : 1),
		returnPath,
		returnHistoryIndex: context.returnHistoryIndex,
		contextUpdatedAt: context.updatedAt,
	};
}

function getStorage(): Storage | null {
	try {
		return typeof sessionStorage === "undefined" ? null : sessionStorage;
	} catch {
		return null;
	}
}

function writeStorageValue(
	storage: Storage,
	key: string,
	value: string,
): boolean {
	try {
		storage.setItem(key, value);
		return storage.getItem(key) === value;
	} catch {
		return false;
	}
}

/**
 * Saves up to 500 valid, unique media IDs (centered around activeMediaId when
 * the list exceeds 500) and the return route in session storage for detail
 * navigation. Storage failures are ignored.
 *
 * @param returnPath - Route to restore when leaving the detail view.
 * @param items - Ordered collection used to determine neighboring media.
 * @param activeMediaId - Currently opened media ID used to center the window.
 */
export function saveMediaContext(
	returnPath: string,
	items: readonly MediaContextItem[],
	activeMediaId?: string,
): void {
	const storage = getStorage();
	if (!storage) return;

	const uniqueItems = new Map<string, MediaContextItem>();
	for (const item of items) {
		if (
			!(mediaIdSchema(item.id) instanceof type.errors) &&
			!(mediaSourceIdSchema(item.mediaSourceId) instanceof type.errors)
		) {
			uniqueItems.set(item.id, {
				id: item.id,
				mediaSourceId: item.mediaSourceId,
			});
		}
	}
	const orderedItems = [...uniqueItems.values()];
	let windowItems = orderedItems;
	if (orderedItems.length > MAX_CONTEXT_ITEMS) {
		const activeIndex = activeMediaId
			? orderedItems.findIndex((item) => item.id === activeMediaId)
			: -1;
		if (activeIndex >= 0) {
			const halfWindow = Math.floor(MAX_CONTEXT_ITEMS / 2);
			const start = Math.max(
				0,
				Math.min(
					activeIndex - halfWindow,
					orderedItems.length - MAX_CONTEXT_ITEMS,
				),
			);
			windowItems = orderedItems.slice(start, start + MAX_CONTEXT_ITEMS);
		} else {
			windowItems = orderedItems.slice(0, MAX_CONTEXT_ITEMS);
		}
	}

	const historyState: unknown =
		typeof window === "undefined" ? undefined : window.history.state;
	const returnHistoryIndex =
		isRecord(historyState) && Number.isInteger(historyState.__TSR_index)
			? historyState.__TSR_index
			: undefined;
	const context: StoredMediaContext = {
		items: windowItems,
		returnPath,
		...(typeof returnHistoryIndex === "number" && returnHistoryIndex >= 0
			? { returnHistoryIndex }
			: {}),
		updatedAt: Date.now(),
	};
	const serialized = JSON.stringify(context);

	// Each write is independent. A full session store should not prevent the
	// other value from being retained or make detail navigation throw.
	writeStorageValue(storage, UI_STORAGE_KEYS.mediaContext, serialized);
	writeStorageValue(storage, UI_STORAGE_KEYS.mediaReturn, returnPath);
}

/** Reads stored detail-navigation context, discarding invalid items and returning null for malformed or unavailable context. */
export function readMediaContext(): StoredMediaContext | null {
	const storage = getStorage();
	if (!storage) return null;

	try {
		const raw = readUiStorageValue(storage, UI_STORAGE_KEYS.mediaContext);
		if (!raw) return null;
		const value: unknown = JSON.parse(raw);
		if (!isRecord(value) || !Array.isArray(value.items)) return null;

		const items = value.items.flatMap((item) => {
			if (!isRecord(item)) return [];
			const mediaId = mediaIdSchema(item.id);
			const mediaSourceId = mediaSourceIdSchema(item.mediaSourceId);
			return !(mediaId instanceof type.errors) &&
				!(mediaSourceId instanceof type.errors)
				? [{ id: mediaId, mediaSourceId }]
				: [];
		});
		if (typeof value.returnPath !== "string") return null;

		return {
			items,
			returnPath: value.returnPath,
			...(typeof value.returnHistoryIndex === "number" &&
			Number.isInteger(value.returnHistoryIndex) &&
			value.returnHistoryIndex >= 0
				? { returnHistoryIndex: value.returnHistoryIndex }
				: {}),
			updatedAt:
				typeof value.updatedAt === "number" ? value.updatedAt : Date.now(),
		};
	} catch {
		return null;
	}
}

export function readMediaReturnPath(): string | null {
	const storage = getStorage();
	return storage
		? readUiStorageValue(storage, UI_STORAGE_KEYS.mediaReturn)
		: null;
}

/** Removes the separate return-path entry without removing the stored media context. */
export function clearMediaReturnPath(): void {
	const storage = getStorage();
	if (!storage) return;
	removeUiStorageValue(storage, UI_STORAGE_KEYS.mediaReturn);
}

/** Finds adjacent items in the stored collection order; an unknown ID has no neighbors. */
export function findMediaNeighbors(mediaId: string): {
	next: MediaContextItem | undefined;
	previous: MediaContextItem | undefined;
} {
	const context = readMediaContext();
	if (!context) return { next: undefined, previous: undefined };
	const index = context.items.findIndex((item) => item.id === mediaId);
	if (index < 0) return { next: undefined, previous: undefined };
	return {
		next: context.items[index + 1],
		previous: index > 0 ? context.items[index - 1] : undefined,
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
