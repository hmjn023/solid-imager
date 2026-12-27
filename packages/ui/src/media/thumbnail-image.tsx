import { WebKitGridScrollContext } from "./media-grid-item";
import type { MediaSafe } from "@solid-imager/core/media";
import type {
	BuildThumbnailUrlArgs,
	ThumbnailRequestSize,
} from "./thumbnail-source";
import ImageOff from "@lucide/solid/icons/image-off";
import type { JSX } from "@solidjs/web";
import {
	createEffect,
	createMemo,
	createSignal,
	isHydrating,
	onCleanup,
	onSettled,
	useContext,
	Show,
	untrack,
} from "solid-js";
import { cn } from "../utils/cn";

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
	onTerminalError?: () => void;
	referrerPolicy?: JSX.ImgHTMLAttributes<HTMLImageElement>["referrerpolicy"];
	showErrorIcon?: boolean;
	showLoadingShimmer?: boolean;
	sizes?: string;
	source: ThumbnailSource | StaticThumbnailSource | null;
	width?: number | null;
}

type ThumbnailPresentationProps = Omit<ThumbnailImageProps, "source">;

function revealThumbnail(image: HTMLImageElement | undefined) {
	if (
		!image ||
		!image.closest("[data-media-results]") ||
		image.dataset.revealed !== undefined
	)
		return;
	image.dataset.revealed = "";
}

function cancelPendingImage(image: HTMLImageElement | undefined) {
	if (!image || image.complete) return;
	image.removeAttribute("srcset");
	image.removeAttribute("src");
}

function ThumbnailFallback(
	props: Pick<ThumbnailPresentationProps, "alt" | "fallback" | "showErrorIcon">,
) {
	return (
		<div class="flex h-full w-full flex-col items-center justify-center gap-1 overflow-hidden bg-muted p-2 text-center text-muted-foreground text-xs break-words">
			<Show when={props.showErrorIcon}>
				<ImageOff aria-hidden="true" class="size-5 shrink-0 opacity-70" />
			</Show>
			<span class="line-clamp-3">{props.fallback ?? props.alt}</span>
		</div>
	);
}

function ThumbnailShimmer() {
	return (
		<div
			aria-hidden="true"
			class="pointer-events-none absolute inset-0 overflow-hidden bg-muted"
		>
			<div class="h-full w-full -translate-x-full bg-gradient-to-r from-transparent via-background/50 to-transparent motion-safe:animate-shimmer" />
		</div>
	);
}

type HttpThumbnailImageProps = ThumbnailPresentationProps & {
	media: MediaSafe;
	maxRetries?: number;
	requestedSize?: ThumbnailRequestSize;
	retryDelayMs?: number;
	sourceRootPath?: string;
};

/** HTTP thumbnails use native responsive loading and only schedule retries on errors. */
export function createHttpThumbnailImage(
	buildThumbnailUrl: (args: BuildThumbnailUrlArgs) => string,
) {
	return function HttpThumbnailImage(props: HttpThumbnailImageProps) {
		const source = createMemo(() => {
			const { id: mediaId, mediaSourceId, modifiedAt } = props.media;
			const sizes = Boolean(props.sizes);
			const size = props.requestedSize ?? (sizes ? 512 : undefined);
			const urls = (cacheKey: number) => ({
				url: buildThumbnailUrl({ mediaId, mediaSourceId, cacheKey, size }),
				srcSet: sizes
					? ([256, 512] as const)
							.map(
								(size) =>
									`${buildThumbnailUrl({ mediaId, mediaSourceId, cacheKey, size })} ${size}w`,
							)
							.join(", ")
					: undefined,
			});
			return {
				...urls(new Date(modifiedAt).getTime()),
				retry: {
					build: () => urls(Date.now()),
					delayMs: props.retryDelayMs ?? 1500,
					maxAttempts: props.maxRetries ?? 10,
				},
			};
		});
		return (
			<StaticThumbnailImage
				cancelOnUnmount={props.cancelOnUnmount}
				alt={props.alt}
				class={props.class}
				enabled={props.enabled}
				fallback={props.fallback}
				fetchpriority={props.fetchpriority}
				height={props.height}
				loading={props.loading}
				onSettled={props.onSettled}
				sizes={props.sizes}
				source={source()}
				width={props.width}
			/>
		);
	};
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
	const limited = useContext(WebKitGridScrollContext);
	let released: RetriableStaticSource | undefined;
	const settle = () => {
		if (limited && props.cancelOnUnmount) {
			if (released === props.source) return;
			released = props.source;
		}
		props.onSettled?.();
	};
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
	const settleImage = (alreadyVisible: boolean) => {
		const source = current();
		const key =
			source && (props.cancelOnUnmount || alreadyVisible)
				? thumbnailDisplayKey(source, props.sizes)
				: undefined;
		if (!alreadyVisible && (!key || !displayedThumbnails.has(key)))
			revealThumbnail(image);
		if (key) {
			if (
				displayedThumbnails.size >= DISPLAYED_THUMBNAIL_LIMIT &&
				!displayedThumbnails.has(key)
			) {
				const first = displayedThumbnails.values().next().value;
				if (first !== undefined) displayedThumbnails.delete(first);
			}
			displayedThumbnails.add(key);
		}
		settle();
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
			settle();
			return;
		}
		// A missing thumbnail can take seconds to generate. Release its initial
		// request slot while the retry timer waits so other tiles can load.
		if (limited && props.cancelOnUnmount && props.enabled !== false) settle();
		const { build, delayMs } = source.retry;
		timer = setTimeout(() => {
			if (source === props.source)
				setRetry({ source, attempt: attempt + 1, replacement: build() });
		}, delayMs);
	};

	const hydrating = isHydrating();
	onSettled(() => {
		if (!hydrating || !image?.currentSrc || !image.complete) return;
		// The SSR image is already visible. Replaying the reveal would hide it
		// again, including when the grid switches to virtual rows.
		if (image.naturalWidth) settleImage(true);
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
						onLoad={() => settleImage(false)}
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
	const request = createMemo(() => {
		const source = props.source;
		if (!source || props.enabled === false) return;
		if (!("url" in source)) source.getRevision?.();
		return { source };
	});
	type Request = NonNullable<ReturnType<typeof request>>;
	type Load = {
		request: Request;
		url: string;
		fallback?: boolean;
		token?: number;
		settle: () => void;
	};
	const [dynamic, setDynamic] = createSignal<Load>();
	const [srcSet, setSrcSet] = createSignal<string>();
	const [failure, setFailure] = createSignal<{
		request: Request;
		fallback?: Load;
	}>();
	const [loadedUrl, setLoadedUrl] = createSignal<string>();
	let image: HTMLImageElement | undefined;
	let generation = 0;

	const createSettlement = (current: Request, token?: number) => {
		let settled = false;
		return () => {
			if (
				settled ||
				(token !== undefined && token !== generation) ||
				current !== untrack(request)
			)
				return;
			settled = true;
			props.onSettled?.();
		};
	};
	const active = createMemo<Load | undefined>(() => {
		const current = request();
		if (!current) return;
		const { source } = current;
		if ("url" in source) {
			const failed = failure();
			if (failed?.request === current) return failed.fallback;
			if (!source.url) return;
			return {
				request: current,
				url: source.url,
				settle: createSettlement(current),
			};
		}
		const load = dynamic();
		return load?.request === current && load.url ? load : undefined;
	});
	createEffect(request, (current) => {
		if (!current || "url" in current.source) return;
		const { source } = current;
		let cancelled = false;
		const load = () => {
			if (cancelled) return;
			const token = ++generation;
			const isCurrent = () =>
				!cancelled && generation === token && current === untrack(request);
			const settle = createSettlement(current, token);
			setDynamic(undefined);
			setSrcSet(undefined);
			const applyUrl = (url: string) => {
				if (isCurrent()) setDynamic({ request: current, url, settle, token });
			};
			const failUrl = () => {
				if (!isCurrent()) return;
				setDynamic(undefined);
				settle();
				untrack(() => source.onError?.());
			};
			try {
				const url = untrack(() => source.getUrl());
				if (typeof url === "string") applyUrl(url);
				else void url.then(applyUrl, failUrl);
			} catch {
				failUrl();
				return;
			}
			// A failed responsive candidate must not discard a usable primary URL.
			const applySrcSet = (value?: string) => {
				if (isCurrent()) setSrcSet(value);
			};
			try {
				const value = untrack(() => source.getSrcSet?.());
				if (typeof value === "string" || value === undefined)
					applySrcSet(value);
				else void value.then(applySrcSet, settle);
			} catch {
				settle();
			}
		};
		load();
		const unsubscribe = untrack(() => source.subscribe?.(load));
		return () => {
			cancelled = true;
			++generation;
			unsubscribe?.();
		};
	});

	const isActive = (element: HTMLImageElement, load: Load) =>
		element === image &&
		load === active() &&
		(load.token === undefined || load.token === generation);
	const handleError = (element: HTMLImageElement, load: Load) => {
		if (!isActive(element, load)) return;
		const { source } = load.request;
		if ("url" in source) {
			const failedUrl = element.currentSrc || element.src;
			if (
				!load.fallback &&
				source.fallbackUrl &&
				source.fallbackUrl !== load.url &&
				failedUrl !== URL.parse(source.fallbackUrl, element.baseURI)?.href
			) {
				setFailure({
					request: load.request,
					fallback: { ...load, url: source.fallbackUrl, fallback: true },
				});
				return;
			}
			setFailure({ request: load.request });
			load.settle();
			untrack(() => props.onTerminalError?.());
			return;
		}
		setDynamic(undefined);
		load.settle();
		const token = ++generation;
		untrack(() => source.onError?.());
		void (async () => {
			try {
				const url = await source.getUrl();
				if (
					token === generation &&
					request() === load.request &&
					url !== load.url
				) {
					setDynamic({ ...load, url, token });
				}
			} catch {
				// The image error already settled this load.
			}
		})();
	};

	onSettled(() => {
		const load = active();
		if (
			load &&
			"url" in load.request.source &&
			image?.currentSrc &&
			image.complete
		) {
			if (image.naturalWidth) {
				setLoadedUrl(load.url);
				if (hydrating) load.settle();
			} else if (hydrating) {
				handleError(image, load);
			}
		}
	});

	return (
		<Show
			fallback={
				<ThumbnailFallback
					alt={props.alt}
					fallback={props.fallback}
					showErrorIcon={props.showErrorIcon}
				/>
			}
			keyed
			when={active()}
		>
			{(load) => {
				const { source } = load.request;
				const isLoaded = () => loadedUrl() === load.url;
				const imageSrcSet = () =>
					"url" in source
						? load.fallback
							? undefined
							: source.srcSet
						: srcSet();
				let elementForLoad: HTMLImageElement | undefined;
				onCleanup(() => {
					if (props.cancelOnUnmount) cancelPendingImage(elementForLoad);
					if (image === elementForLoad) image = undefined;
				});
				const imageElement = (
					<img
						alt={props.alt}
						class={
							props.showLoadingShimmer
								? cn(
										props.class,
										"motion-safe:transition-opacity motion-safe:duration-200",
										isLoaded() ? "opacity-100" : "opacity-0",
									)
								: props.class
						}
						decoding="async"
						draggable="false"
						fetchpriority={props.fetchpriority}
						height={props.height ?? undefined}
						loading={props.loading}
						onDragStart={(event) => event.preventDefault()}
						onError={(event) => handleError(event.currentTarget, load)}
						onLoad={(event) => {
							if (!isActive(event.currentTarget, load)) return;
							if (!props.showLoadingShimmer)
								revealThumbnail(event.currentTarget);
							setLoadedUrl(load.url);
							load.settle();
							if (!("url" in source)) source.onLoad?.();
						}}
						ref={(element) => {
							elementForLoad = element;
							image = element;
							if (
								props.showLoadingShimmer &&
								element.complete &&
								element.naturalWidth > 0
							) {
								setLoadedUrl(load.url);
							}
						}}
						referrerpolicy={props.referrerPolicy}
						sizes={!("url" in source) && srcSet() ? props.sizes : undefined}
						srcset={imageSrcSet()}
						src={load.url}
						width={props.width ?? undefined}
					/>
				);
				return (
					<Show when={props.showLoadingShimmer} fallback={imageElement}>
						<Show when={!isLoaded()}>
							<ThumbnailShimmer />
						</Show>
						{imageElement}
					</Show>
				);
			}}
		</Show>
	);
}
