import type { Media } from "@solid-imager/core/media";
import { createEffect, createSignal, onCleanup } from "solid-js";
import type { ThumbnailSource } from "./thumbnail-image";

const DEFAULT_HTTP_MAX_RETRIES = 10;
const DEFAULT_HTTP_RETRY_DELAY_MS = 1500;
const DEFAULT_LOCAL_MAX_RETRIES = 40;
const DEFAULT_LOCAL_RETRY_DELAY_MS = 1500;
const THUMBNAIL_MIME_TYPE = "image/webp";

const MIME_BY_EXTENSION: Record<string, string> = {
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	webp: "image/webp",
	gif: "image/gif",
	bmp: "image/bmp",
	svg: "image/svg+xml",
};

export type BuildThumbnailUrlArgs = {
	cacheKey: number;
	mediaId: string;
	mediaSourceId: string;
	size?: ThumbnailRequestSize;
};

export type ThumbnailRequestSize = 256 | 512;

export type CreateHttpThumbnailSourceProps = {
	buildUrl: (args: BuildThumbnailUrlArgs) => string;
	defaultSize?: ThumbnailRequestSize;
	maxRetries?: number;
	mediaId: string;
	mediaSourceId: string;
	modifiedAt: Date | string;
	responsiveSizes?: readonly ThumbnailRequestSize[];
	retryDelayMs?: number;
};

export type ThumbnailResource = {
	filePath: string;
	url: string;
};

export type ObjectUrlAdapter = {
	create(bytes: Uint8Array, mimeType: string): string;
	revoke(url: string): void;
};

export type CreateLocalThumbnailSourceProps = {
	getThumbnailResource: (
		mediaSourceId: string,
		mediaId: string,
		cacheKey: number,
	) => Promise<ThumbnailResource>;
	joinPath: (rootPath: string, filePath: string) => string;
	maxRetries?: number;
	media: Media;
	objectUrl: ObjectUrlAdapter;
	readFile: (path: string) => Promise<Uint8Array>;
	retryDelayMs?: number;
	sourceRootPath?: string;
	subscribeToThumbnailReady: (
		mediaId: string,
		callback: () => void,
	) => () => void;
};

function revokeObjectUrl(adapter: ObjectUrlAdapter, url: string | null) {
	if (url?.startsWith("blob:")) {
		adapter.revoke(url);
	}
}

function resolveMimeType(fileName: string) {
	const extension = fileName.split(".").pop()?.toLowerCase();
	return (
		(extension && MIME_BY_EXTENSION[extension]) || "application/octet-stream"
	);
}

/** Creates a thumbnail source with cache-busting retries and optional responsive URLs. Use within a Solid owner for cleanup. */
export function createHttpThumbnailSource(
	props: CreateHttpThumbnailSourceProps,
): ThumbnailSource {
	const [cacheKey, setCacheKey] = createSignal(() =>
		new Date(props.modifiedAt).getTime(),
	);
	const [retryCount, setRetryCount] = createSignal(0);
	const listeners = new Set<() => void>();
	let retryTimer: ReturnType<typeof setTimeout> | undefined;

	const clearRetryTimer = () => {
		if (retryTimer) {
			clearTimeout(retryTimer);
			retryTimer = undefined;
		}
	};

	createEffect(
		() => [props.mediaId, props.mediaSourceId, props.modifiedAt] as const,
		([, , modifiedAt]) => {
			clearRetryTimer();
			setRetryCount(0);
			setCacheKey(new Date(modifiedAt).getTime());
		},
		{ defer: true },
	);

	onCleanup(() => {
		clearRetryTimer();
		listeners.clear();
	});

	return {
		getRevision: () => [
			cacheKey(),
			props.mediaId,
			props.mediaSourceId,
			props.defaultSize,
			props.responsiveSizes,
			props.buildUrl,
		],
		getUrl() {
			return props.buildUrl({
				cacheKey: cacheKey(),
				mediaId: props.mediaId,
				mediaSourceId: props.mediaSourceId,
				size: props.defaultSize,
			});
		},
		getSrcSet() {
			return props.responsiveSizes
				?.map(
					(size) =>
						`${props.buildUrl({
							cacheKey: cacheKey(),
							mediaId: props.mediaId,
							mediaSourceId: props.mediaSourceId,
							size,
						})} ${size}w`,
				)
				.join(", ");
		},
		onLoad() {
			clearRetryTimer();
		},
		onError() {
			if (retryCount() >= (props.maxRetries ?? DEFAULT_HTTP_MAX_RETRIES)) {
				return;
			}
			clearRetryTimer();
			retryTimer = setTimeout(() => {
				setRetryCount((prev) => prev + 1);
				setCacheKey(Date.now());
				for (const listener of listeners) listener();
			}, props.retryDelayMs ?? DEFAULT_HTTP_RETRY_DELAY_MS);
		},
		subscribe(callback) {
			listeners.add(callback);
			return () => listeners.delete(callback);
		},
	};
}

/**
 * Creates a local thumbnail source with file and original-image fallbacks and retries.
 * Must be created under a Solid owner so timers and object URLs are released on cleanup.
 *
 * @param props - File access, object URL, and thumbnail-ready adapters plus retry settings.
 * @returns A source suitable for ThumbnailImage.
 */
export function createLocalThumbnailSource(
	props: CreateLocalThumbnailSourceProps,
): ThumbnailSource {
	const [url, setUrl] = createSignal<string | null>(null);
	const [fallbackUrl, setFallbackUrl] = createSignal<string | null>(null);
	const [thumbnailFilePath, setThumbnailFilePath] = createSignal<string | null>(
		null,
	);
	const [retryCount, setRetryCount] = createSignal(0);
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let revokeOnLoad: string | null = null;
	let lastRequestId = 0;

	const clearRetryTimer = () => {
		if (retryTimer) {
			clearTimeout(retryTimer);
			retryTimer = undefined;
		}
	};

	const scheduleRetry = () => {
		if (retryCount() >= (props.maxRetries ?? DEFAULT_LOCAL_MAX_RETRIES)) {
			return;
		}
		clearRetryTimer();
		retryTimer = setTimeout(() => {
			setRetryCount((count) => count + 1);
			void loadThumbnail();
		}, props.retryDelayMs ?? DEFAULT_LOCAL_RETRY_DELAY_MS);
	};

	const loadThumbnail = async () => {
		lastRequestId += 1;
		const requestId = lastRequestId;
		try {
			const resource = await props.getThumbnailResource(
				props.media.mediaSourceId,
				props.media.id,
				new Date(props.media.modifiedAt).getTime(),
			);
			if (requestId !== lastRequestId) {
				return;
			}
			setThumbnailFilePath(resource.filePath);
			setUrl(resource.url);
		} catch {
			if (requestId !== lastRequestId) {
				return;
			}
			setThumbnailFilePath(null);
			setUrl(null);
		}
	};

	const setBlobFallbackUrl = (blobUrl: string) => {
		setFallbackUrl((current) => {
			revokeObjectUrl(props.objectUrl, current);
			return blobUrl;
		});
		revokeOnLoad = blobUrl;
	};

	const handleOriginalFallback = async (rootPath: string | undefined) => {
		if (rootPath && !fallbackUrl()) {
			try {
				const bytes = await props.readFile(
					props.joinPath(rootPath, props.media.filePath),
				);
				setBlobFallbackUrl(
					props.objectUrl.create(bytes, resolveMimeType(props.media.fileName)),
				);
				scheduleRetry();
			} catch {
				scheduleRetry();
			}
			return;
		}
		scheduleRetry();
	};

	createEffect(
		() =>
			[
				props.media.id,
				props.media.mediaSourceId,
				props.media.modifiedAt,
			] as const,
		() => {
			clearRetryTimer();
			setRetryCount(0);
			setFallbackUrl((current) => {
				revokeObjectUrl(props.objectUrl, current);
				return null;
			});
			setThumbnailFilePath(null);
			setUrl(null);
			void loadThumbnail();
		},
	);

	onCleanup(() => {
		clearRetryTimer();
		const current = fallbackUrl();
		if (current) {
			revokeObjectUrl(props.objectUrl, current);
		}
		if (revokeOnLoad && revokeOnLoad !== current) {
			revokeObjectUrl(props.objectUrl, revokeOnLoad);
		}
	});

	return {
		getRevision: () => [props.media.id, fallbackUrl() ?? url()],
		async getUrl() {
			return fallbackUrl() ?? url() ?? "";
		},
		subscribe(callback) {
			return props.subscribeToThumbnailReady(props.media.id, () => {
				clearRetryTimer();
				setRetryCount(0);
				void loadThumbnail().finally(callback);
			});
		},
		onLoad() {
			clearRetryTimer();
			if (revokeOnLoad) {
				revokeObjectUrl(props.objectUrl, revokeOnLoad);
				revokeOnLoad = null;
			}
		},
		onError() {
			void handleImageError().catch(() => {
				setUrl(null);
			});
		},
	};

	async function handleImageError() {
		setUrl(null);
		const currentThumbnailFilePath = thumbnailFilePath();
		const rootPath = props.sourceRootPath;

		if (currentThumbnailFilePath) {
			try {
				const bytes = await props.readFile(currentThumbnailFilePath);
				setBlobFallbackUrl(props.objectUrl.create(bytes, THUMBNAIL_MIME_TYPE));
				clearRetryTimer();
			} catch {
				setThumbnailFilePath(null);
				await handleOriginalFallback(rootPath);
			}
			return;
		}

		await handleOriginalFallback(rootPath);
	}
}
