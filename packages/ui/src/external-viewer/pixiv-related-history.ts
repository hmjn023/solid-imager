import "@solid-imager/core/ark-config";
import {
	pixivRelatedNextIdsSchema,
	pixivRelatedPageSchema,
} from "@solid-imager/core/external-viewer";
import { type } from "arktype";
import {
	readUiStorageValue,
	removeUiStorageValue,
	sessionKey,
} from "../shared/ui-storage";

const prefix = "solid-imager:pixiv-related-history:v1:";
const pageParamSchema = pixivRelatedNextIdsSchema.or("null | undefined");
const snapshotDataSchema = type({
	pages: pixivRelatedPageSchema.array().atLeastLength(1),
	pageParams: pageParamSchema
		.array()
		.pipe((params) => params.map((param) => param ?? undefined)),
}).narrow((data) => data.pages.length === data.pageParams.length);
const snapshotSchema = type({
	data: snapshotDataSchema,
	scrollTop: "number >= 0",
	"focusId?": "1 <= number.integer <= 9007199254740991",
});

export type PixivRelatedSnapshot = typeof snapshotSchema.infer;

export function readPixivRelatedSnapshot(
	key: string,
): PixivRelatedSnapshot | undefined {
	try {
		const raw = readUiStorageValue(sessionStorage, sessionKey(prefix + key));
		const parsed = snapshotSchema(raw ? JSON.parse(raw) : undefined);
		return parsed instanceof type.errors ? undefined : parsed;
	} catch {
		return undefined;
	}
}

export function writePixivRelatedSnapshot(
	key: string,
	snapshot: PixivRelatedSnapshot,
) {
	try {
		sessionStorage.setItem(sessionKey(prefix + key), JSON.stringify(snapshot));
	} catch {
		// Keep in-memory navigation usable when browser storage is unavailable.
	}
}

export function clearPixivRelatedSnapshots() {
	try {
		const keys = Array.from({ length: sessionStorage.length }, (_, index) =>
			sessionStorage.key(index),
		).filter(
			(key): key is string =>
				key !== null && key.startsWith(sessionKey(prefix)),
		);
		for (const key of keys) removeUiStorageValue(sessionStorage, key);
	} catch {
		// Browser storage is optional.
	}
}
