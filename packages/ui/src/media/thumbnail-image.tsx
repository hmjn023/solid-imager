import type { JSX } from "@solidjs/web";
import {
	createEffect,
	createSignal,
	isHydrating,
	onCleanup,
	onSettled,
	Show,
	untrack,
} from "solid-js";

export interface ThumbnailSource {
	getUrl(): string | Promise<string>;
	/** Reactive inputs for the URL readers, which run in the loading callback. */
	getRevision?: () => unknown;
	getSrcSet?(): string | undefined | Promise<string | undefined>;
	onError?(): void;
	onLoad?(): void;
	subscribe?(callback: () => void): () => void;
}

export interface StaticThumbnailSource {
	url: string;
	srcSet?: string;
	fallbackUrl?: string;
}

export interface ThumbnailImageProps {
	cancelOnUnmount?: boolean;
	onSettled?: () => void;
	alt: string;
	class?: string;
	enabled?: boolean;
	fallback?: string;
	fetchpriority?: "high" | "low" | "auto";
	height?: number | null;
	loading?: "eager" | "lazy";
	referrerPolicy?: JSX.ImgHTMLAttributes<HTMLImageElement>["referrerpolicy"];
	sizes?: string;
	source: ThumbnailSource | StaticThumbnailSource | null;
	width?: number | null;
}

type ThumbnailPresentationProps = Omit<ThumbnailImageProps, "source">;

function cancelPendingImage(image: HTMLImageElement | undefined) {
	if (!image || image.complete) return;
	image.removeAttribute("srcset");
	image.removeAttribute("src");
}

function ThumbnailFallback(
	props: Pick<ThumbnailPresentationProps, "alt" | "fallback">,
) {
	return (
		<div class="flex h-full w-full items-center justify-center overflow-hidden bg-muted p-2 text-center text-muted-foreground text-xs break-words">
			<span class="line-clamp-3">{props.fallback ?? props.alt}</span>
		</div>
	);
}

type RetriableStaticSource = StaticThumbnailSource & {
	retry?: {
		delayMs: number;
		maxAttempts: number;
		build: () => StaticThumbnailSource;
	};
};

const DISPLAYED_THUMBNAIL_LIMIT = 512;
const displayedThumbnails = new Set<string>();

function thumbnailDisplayKey(source: StaticThumbnailSource, sizes?: string) {
	return JSON.stringify([
		source.url,
		source.srcSet,
		sizes ? window.innerWidth : undefined,
		source.srcSet ? window.devicePixelRatio : undefined,
		sizes,
	]);
}

/** Renders HTTP thumbnails directly and schedules work only after a failed load. */
export function StaticThumbnailImage(
	props: ThumbnailPresentationProps & { source: RetriableStaticSource },
) {
	const [retry, setRetry] = createSignal<{
		source: RetriableStaticSource;
		attempt: number;
		replacement?: StaticThumbnailSource;
	}>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let image: HTMLImageElement | undefined;
	const current = () => {
		const source = props.source;
		const state = retry();
		return state?.source === source ? state.replacement : source;
	};
	const clearTimer = () => clearTimeout(timer);
	const onLoad = () => {
		const source = current();
		if (props.cancelOnUnmount && source) {
			const key = thumbnailDisplayKey(source, props.sizes);
			if (
				displayedThumbnails.size >= DISPLAYED_THUMBNAIL_LIMIT &&
				!displayedThumbnails.has(key)
			) {
				const first = displayedThumbnails.values().next().value;
				if (first !== undefined) displayedThumbnails.delete(first);
			}
			displayedThumbnails.add(key);
		}
		props.onSettled?.();
	};
	const allowedSource = () => {
		const source = current();
		if (props.enabled !== false) return source;
		if (
			source &&
			props.cancelOnUnmount &&
			typeof window !== "undefined" &&
			displayedThumbnails.has(thumbnailDisplayKey(source, props.sizes))
		)
			return source;
	};
	const onError = () => {
		const source = props.source;
		const state = retry();
		const attempt = state?.source === source ? state.attempt : 0;
		clearTimer();
		setRetry({ source, attempt });
		if (!source.retry || attempt >= source.retry.maxAttempts) {
			props.onSettled?.();
			return;
		}
		const { build, delayMs } = source.retry;
		timer = setTimeout(() => {
			if (source === props.source)
				setRetry({ source, attempt: attempt + 1, replacement: build() });
		}, delayMs);
	};

	const hydrating = isHydrating();
	onSettled(() => {
		if (!hydrating || !image?.currentSrc || !image.complete) return;
		if (image.naturalWidth) onLoad();
		else onError();
	});
	onCleanup(clearTimer);

	return (
		<Show
			when={allowedSource()}
			fallback={<ThumbnailFallback alt={props.alt} fallback={props.fallback} />}
		>
			{(source) => {
				onCleanup(() => {
					if (props.cancelOnUnmount) cancelPendingImage(image);
					image = undefined;
				});
				return (
					<img
						alt={props.alt}
						class={props.class}
						decoding="async"
						draggable="false"
						fetchpriority={props.fetchpriority}
						height={props.height ?? undefined}
						loading={props.loading}
						onError={onError}
						onLoad={onLoad}
						ref={(element) => {
							image = element;
						}}
						referrerpolicy={props.referrerPolicy}
						sizes={source().srcSet ? props.sizes : undefined}
						srcset={source().srcSet}
						src={source().url}
						width={props.width ?? undefined}
					/>
				);
			}}
		</Show>
	);
}

export function ThumbnailImage(props: ThumbnailImageProps) {
	const hydrating = isHydrating();
	const [url, setUrl] = createSignal<string | null>(null);
	const [srcSet, setSrcSet] = createSignal<string | undefined>();
	const [error, setError] = createSignal(false);
	const [failedStaticSource, setFailedStaticSource] = createSignal<{
		source: StaticThumbnailSource;
		retry: boolean;
	}>();
	let previousSource: ThumbnailSource | undefined;
	let loadGeneration = 0;
	let image: HTMLImageElement | undefined;

	const staticSource = () => {
		const source = props.source;
		return source && "url" in source ? source : undefined;
	};
	const staticFailure = () => {
		const failure = failedStaticSource();
		return failure?.source === staticSource() ? failure : undefined;
	};
	const imageUrl = () => {
		if (props.enabled === false) return;
		const source = staticSource();
		if (!source) return error() || !props.source ? undefined : url();
		const failure = staticFailure();
		return failure
			? failure.retry
				? source.fallbackUrl
				: undefined
			: source.url;
	};
	const imageSrcSet = () => {
		const source = staticSource();
		return source ? (staticFailure() ? undefined : source.srcSet) : srcSet();
	};

	createEffect(
		() => {
			const source = props.source;
			return source && !("url" in source)
				? {
						source,
						enabled: props.enabled !== false,
						revision: source.getRevision?.(),
					}
				: undefined;
		},
		(request) => {
			if (!request) return;
			const { source, enabled } = request;
			++loadGeneration;
			if (source !== previousSource) {
				previousSource = source;
				setUrl(null);
				setSrcSet(undefined);
				setError(false);
			}
			if (!enabled) {
				return;
			}
			setError(false);
			let cancelled = false;
			const isCurrent = (generation: number) =>
				!cancelled && generation === loadGeneration;

			const applyResolvedUrl = (resolved: string, generation: number) => {
				if (isCurrent(generation)) {
					setUrl(resolved);
				}
			};

			const load = () => {
				if (cancelled) return;
				const generation = ++loadGeneration;
				try {
					const resolved = untrack(() => source.getUrl());
					if (typeof resolved === "string") {
						applyResolvedUrl(resolved, generation);
						return;
					}
					void resolved
						.then((value) => applyResolvedUrl(value, generation))
						.catch(() => {
							if (isCurrent(generation)) {
								setError(true);
								untrack(() => source.onError?.());
							}
						});
				} catch {
					if (isCurrent(generation)) {
						setError(true);
						untrack(() => source.onError?.());
					}
				}
			};
			const loadSrcSet = () => {
				const generation = loadGeneration;
				try {
					const resolved = untrack(() => source.getSrcSet?.());
					if (typeof resolved === "string" || resolved === undefined) {
						if (isCurrent(generation)) setSrcSet(resolved);
						return;
					}
					void resolved.then((value) => {
						if (isCurrent(generation)) setSrcSet(value);
					});
				} catch {
					if (isCurrent(generation)) setSrcSet(undefined);
				}
			};

			load();
			loadSrcSet();

			const unsubscribe = untrack(() =>
				source.subscribe?.(() => {
					if (cancelled) return;
					setError(false);
					load();
					loadSrcSet();
				}),
			);

			return () => {
				cancelled = true;
				unsubscribe?.();
			};
		},
	);

	const handleLoad = () => {
		const source = props.source;
		if (source && !("url" in source)) source.onLoad?.();
		props.onSettled?.();
	};

	const handleError = (element: HTMLImageElement) => {
		const source = props.source;
		if (!source) return;
		if ("url" in source) {
			const failedUrl = element.currentSrc || element.src;
			setFailedStaticSource({
				source,
				retry:
					!!source.fallbackUrl &&
					!staticFailure() &&
					failedUrl !== source.fallbackUrl,
			});
			return;
		}
		const generation = ++loadGeneration;
		setError(true);
		props.onSettled?.();
		untrack(() => source.onError?.());
		const currentUrl = url();
		void (async () => {
			try {
				const resolved = await source.getUrl();
				if (
					generation !== loadGeneration ||
					source !== props.source ||
					resolved === currentUrl
				) {
					return;
				}
				setUrl(resolved);
				setError(false);
			} catch {
				// keep error state
			}
		})();
	};

	onSettled(() => {
		// Recover failures that happened before listeners were attached. A newly
		// mounted image can report complete before it has selected a source.
		if (
			hydrating &&
			staticSource() &&
			image?.currentSrc &&
			image.complete &&
			!image.naturalWidth
		) {
			handleError(image);
		}
	});

	return (
		<Show
			fallback={<ThumbnailFallback alt={props.alt} fallback={props.fallback} />}
			when={imageUrl()}
		>
			{(resolvedUrl) => {
				onCleanup(() => {
					if (props.cancelOnUnmount) cancelPendingImage(image);
					image = undefined;
				});
				return (
					<img
						alt={props.alt}
						class={props.class}
						decoding="async"
						draggable="false"
						fetchpriority={props.fetchpriority}
						height={props.height ?? undefined}
						loading={props.loading}
						onDragStart={(event) => event.preventDefault()}
						onError={(event) => handleError(event.currentTarget)}
						onLoad={handleLoad}
						ref={(element) => {
							image = element;
						}}
						referrerpolicy={props.referrerPolicy}
						sizes={!staticSource() && srcSet() ? props.sizes : undefined}
						srcset={imageSrcSet()}
						src={resolvedUrl()}
						width={props.width ?? undefined}
					/>
				);
			}}
		</Show>
	);
}
