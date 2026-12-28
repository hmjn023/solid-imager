import { createEventListener } from "@solid-primitives/event-listener";
import Minimize2 from "@lucide/solid/icons/minimize-2";
import X from "@lucide/solid/icons/x";
import { PsdLayers } from "./psd-layers";
import { RegionOverlay } from "./region-overlay";
import { cn } from "../utils/cn";
import { t } from "@solid-imager/i18n";
import {
	Toolbar,
	ToolbarButton,
	ToolbarSeparator,
} from "@ui-sdk/solid/toolbar";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Match,
	onCleanup,
	onSettled,
	Show,
	Switch,
} from "solid-js";
import { Button, buttonVariants } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "../primitives/dialog";
import { clampMediaPan, type MediaPan } from "./media-viewer-pan";
import {
	shouldIgnoreDetailShortcut,
	useDetailShortcutPreferences,
} from "./media-detail-layout";
import { LoadingRegion, Skeleton } from "../primitives/skeleton";
import { VideoPlayer } from "./video-player";
import { Maximize2, Minus, Plus, RotateCcw } from "../workspace/icons";

export interface MediaSource {
	type: "image" | "video" | "audio";
	getUrl(signal?: AbortSignal): string | Promise<string>;
	revokeUrl?(url: string): void;
}

export interface MediaViewerProps {
	source:
		| MediaSource
		| { type: MediaSource["type"]; url: string; originalUrl?: string };
	fileName: string;
	placeholderUrl?: string;
	loadPsd?: (signal: AbortSignal) => Promise<Response>;
	width?: number;
	height?: number;
}

type ResolvedMedia = {
	source: MediaViewerProps["source"];
	url: string;
};

function AudioPreview(props: { src: string; onError: () => void }) {
	let audio: HTMLAudioElement | undefined;
	onCleanup(() => {
		if (!audio) return;
		audio.pause();
		audio.removeAttribute("src");
		audio.load();
	});
	return (
		<audio
			class="max-w-full"
			controls
			onError={props.onError}
			preload="metadata"
			ref={(element) => {
				audio = element;
			}}
			src={props.src}
		>
			<track kind="captions" />
		</audio>
	);
}

const PAN_DIRECTIONS = [
	{
		name: "left",
		label: () => t("mediaViewer.directionLeft"),
		symbol: "←",
		x: -40,
		y: 0,
	},
	{
		name: "up",
		label: () => t("mediaViewer.directionUp"),
		symbol: "↑",
		x: 0,
		y: -40,
	},
	{
		name: "down",
		label: () => t("mediaViewer.directionDown"),
		symbol: "↓",
		x: 0,
		y: 40,
	},
	{
		name: "right",
		label: () => t("mediaViewer.directionRight"),
		symbol: "→",
		x: 40,
		y: 0,
	},
] as const;

const DARK_GLASS_HUD_CLASS =
	"border border-border/70 bg-card/85 text-foreground shadow-lg backdrop-blur-md";

const DARK_ICON_BUTTON_CLASS = cn(
	buttonVariants({ size: "icon", variant: "ghost" }),
	"size-11 p-0 text-foreground hover:bg-muted/80 hover:text-foreground focus-visible:ring-ring disabled:text-muted-foreground disabled:hover:bg-transparent data-disabled:pointer-events-none data-disabled:opacity-40 sm:size-8",
);

export type ImageLightboxDialogProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	src: string;
	fallbackSrc?: string;
	fileName: string;
	width?: number;
	height?: number;
	stageClass?: string;
	showRegionOverlay?: boolean;
	returnFocusTo?: () => HTMLElement | undefined;
	onError?: () => void;
};

export function ImageLightboxDialog(props: ImageLightboxDialogProps) {
	const [zoom, setZoom] = createSignal(1);
	const [pan, setPan] = createSignal({ x: 0, y: 0 });
	const [isPanning, setIsPanning] = createSignal(false);
	const [isFullscreen, setIsFullscreen] = createSignal(false);
	const [panAnnouncement, setPanAnnouncement] = createSignal("");
	const pointers = new Map<number, { x: number; y: number }>();
	let viewer: HTMLElement | undefined;
	let viewerImage: HTMLImageElement | undefined;
	let panHandle: HTMLButtonElement | undefined;
	let lastPointer: { x: number; y: number } | undefined;
	let pinchStart:
		| { distance: number; pan: { x: number; y: number }; zoom: number }
		| undefined;
	const zoomPercent = createMemo(() => Math.round(zoom() * 100));
	const clampZoom = (value: number) => Math.min(8, Math.max(1, value));
	const clampPan = (nextPan: MediaPan, nextZoom = zoom()) => {
		if (!viewer) return { x: 0, y: 0 };
		return clampMediaPan(
			nextPan,
			nextZoom,
			{ width: viewer.clientWidth, height: viewer.clientHeight },
			{
				width: props.width ?? viewerImage?.naturalWidth ?? 0,
				height: props.height ?? viewerImage?.naturalHeight ?? 0,
			},
		);
	};
	const panImage = (direction: (typeof PAN_DIRECTIONS)[number]) => {
		if (zoom() <= 1) return;
		const current = pan();
		const next = clampPan({
			x: current.x + direction.x,
			y: current.y + direction.y,
		});
		if (next.x === current.x && next.y === current.y) return;
		setPan(next);
		setPanAnnouncement(
			t("mediaViewer.imageMovedValue", { value0: String(direction.label()) }),
		);
	};
	const resetView = () => {
		setZoom(1);
		setPan({ x: 0, y: 0 });
		pointers.clear();
		lastPointer = undefined;
		pinchStart = undefined;
		setIsPanning(false);
		setPanAnnouncement("");
	};
	const setZoomAroundPoint = (
		nextValue: number,
		point?: { x: number; y: number },
	) => {
		const previousZoom = zoom();
		const nextZoom = clampZoom(nextValue);
		if (nextZoom === previousZoom) return;
		if (nextZoom === 1) {
			resetView();
			return;
		}
		let nextPan = pan();
		if (viewer && point) {
			const bounds = viewer.getBoundingClientRect();
			const origin = {
				x: point.x - bounds.left - bounds.width / 2,
				y: point.y - bounds.top - bounds.height / 2,
			};
			const ratio = nextZoom / previousZoom;
			nextPan = {
				x: origin.x - (origin.x - nextPan.x) * ratio,
				y: origin.y - (origin.y - nextPan.y) * ratio,
			};
		}
		setZoom(nextZoom);
		setPan(clampPan(nextPan, nextZoom));
	};
	const handleViewerKeyDown = (event: KeyboardEvent) => {
		if (
			event.defaultPrevented ||
			event.isComposing ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey
		) {
			return;
		}
		if (
			(event.key === " " || event.code === "Space") &&
			!event.repeat &&
			!event.shiftKey &&
			(event.target === panHandle ||
				!(
					event.target instanceof Element &&
					event.target.closest(
						"[data-media-viewer-controls], button, a, input, textarea, select",
					)
				))
		) {
			event.preventDefault();
			props.onOpenChange(false);
			return;
		}
		if (event.key === "+" || event.key === "=") {
			event.preventDefault();
			setZoomAroundPoint(zoom() * 1.25);
			return;
		}
		if (event.key === "-" || event.key === "_") {
			event.preventDefault();
			setZoomAroundPoint(zoom() / 1.25);
			return;
		}
		if (event.key === "0") {
			event.preventDefault();
			resetView();
			return;
		}
		if (event.target !== panHandle || zoom() <= 1 || event.shiftKey) return;
		const direction = PAN_DIRECTIONS.find(
			(item) => event.key.toLowerCase() === `arrow${item.name}`,
		);
		if (!direction) return;
		event.preventDefault();
		panImage(direction);
	};
	const pointerDistance = () => {
		const points = [...pointers.values()];
		if (points.length < 2) return 0;
		return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
	};
	const handlePointerDown = (event: PointerEvent) => {
		if (event.button !== 0) return;
		if (
			event.target instanceof Element &&
			event.target.closest("[data-media-viewer-controls]")
		) {
			return;
		}
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		panHandle?.focus({ preventScroll: true });
		viewer?.setPointerCapture(event.pointerId);
		if (pointers.size === 2) {
			pinchStart = {
				distance: pointerDistance(),
				pan: pan(),
				zoom: zoom(),
			};
			setIsPanning(true);
			return;
		}
		if (zoom() > 1) {
			lastPointer = { x: event.clientX, y: event.clientY };
			setIsPanning(true);
		}
	};
	const handlePointerMove = (event: PointerEvent) => {
		if (!pointers.has(event.pointerId)) return;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pointers.size >= 2 && pinchStart && pinchStart.distance > 0) {
			const nextZoom = clampZoom(
				pinchStart.zoom * (pointerDistance() / pinchStart.distance),
			);
			setZoom(nextZoom);
			setPan(clampPan(pinchStart.pan, nextZoom));
			return;
		}
		if (!isPanning() || !lastPointer || zoom() <= 1) return;
		const previousPointer = lastPointer;
		const nextPointer = { x: event.clientX, y: event.clientY };
		setPan((current) =>
			clampPan({
				x: current.x + nextPointer.x - previousPointer.x,
				y: current.y + nextPointer.y - previousPointer.y,
			}),
		);
		lastPointer = nextPointer;
	};
	const handlePointerEnd = (event: PointerEvent) => {
		pointers.delete(event.pointerId);
		if (viewer?.hasPointerCapture(event.pointerId)) {
			viewer.releasePointerCapture(event.pointerId);
		}
		pinchStart = undefined;
		lastPointer = undefined;
		setIsPanning(false);
	};
	const handleDragStart = (event: DragEvent) => {
		event.preventDefault();
	};
	const toggleFullscreen = async () => {
		if (!viewer) return;
		try {
			if (document.fullscreenElement === viewer) {
				await document.exitFullscreen();
				return;
			}
			await viewer.requestFullscreen();
		} catch {
			// Fullscreen can be denied by browser policy; the viewer remains usable.
		}
	};

	createEffect(
		() => props.src,
		() => {
			resetView();
		},
	);
	createEventListener(
		() => document,
		"fullscreenchange",
		() => {
			setIsFullscreen(document.fullscreenElement === viewer);
		},
	);
	createEventListener(
		() => window,
		"resize",
		() => setPan((current) => clampPan(current)),
	);

	return (
		<Dialog
			onOpenChange={(open) => {
				props.onOpenChange(open);
				if (!open) resetView();
			}}
			open={props.open}
		>
			<DialogContent
				showCloseButton={false}
				class="dark workspace-theme h-dialog-screen max-h-dialog-screen w-viewport-gutter max-w-none overflow-hidden border-border/60 bg-background/95 p-0 text-foreground shadow-2xl backdrop-blur-sm sm:max-h-dialog-screen-sm sm:w-viewport-gutter-sm"
				onCloseAutoFocus={(event) => {
					const target = props.returnFocusTo?.();
					if (props.open || !target?.isConnected) return;
					event.preventDefault();
					target.focus({ preventScroll: true });
				}}
				onKeyDown={handleViewerKeyDown}
			>
				<DialogTitle class="sr-only">{props.fileName}</DialogTitle>
				<DialogDescription class="sr-only">
					{t("mediaViewer.useTheZoomControlsToZoomUseTheArrow")}
				</DialogDescription>
				<section
					aria-label={t("mediaViewer.valueViewerUseArrowKeysToPanTheEnlarged", {
						value0: String(props.fileName),
					})}
					class={cn(
						"relative flex h-full min-h-0 w-full items-center justify-center overflow-hidden bg-background/95 outline-none backdrop-blur-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring media-viewer-stage",
						props.stageClass,
						{
							"cursor-grabbing": isPanning(),
							"cursor-grab": !isPanning() && zoom() > 1,
							"cursor-zoom-in": !isPanning() && zoom() <= 1,
						},
					)}
					data-media-viewer-interactive
					onDblClick={() => {
						if (zoom() > 1) resetView();
						else setZoomAroundPoint(2);
					}}
					onDragStart={handleDragStart}
					onLostPointerCapture={handlePointerEnd}
					onPointerCancel={handlePointerEnd}
					onPointerDown={handlePointerDown}
					onPointerMove={handlePointerMove}
					onPointerUp={handlePointerEnd}
					onWheel={(event) => {
						if (event.deltaY >= 0 && zoom() <= 1) return;
						event.preventDefault();
						setZoomAroundPoint(zoom() * (event.deltaY < 0 ? 1.12 : 1 / 1.12), {
							x: event.clientX,
							y: event.clientY,
						});
					}}
					ref={(element) => {
						viewer = element;
					}}
					style={{
						"--media-pan-x": `${pan().x}px`,
						"--media-pan-y": `${pan().y}px`,
						"--media-zoom": zoom(),
						"--media-transition-duration": isPanning() ? "0ms" : "150ms",
						"--media-touch-action": zoom() > 1 ? "none" : "pan-y pinch-zoom",
					}}
				>
					<button
						aria-label={t("mediaViewer.panValueUseArrowKeysToMoveTheEnlarged", {
							value0: String(props.fileName),
						})}
						class="absolute inset-0 z-10 h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
						data-media-viewer-pan-handle
						ref={(element) => {
							panHandle = element;
						}}
						type="button"
					/>
					<div
						class="pointer-events-none absolute inset-x-3 top-3 z-20 flex min-w-0 items-center justify-between gap-3"
						data-media-viewer-controls
					>
						<div
							class={cn(
								DARK_GLASS_HUD_CLASS,
								"pointer-events-auto min-w-0 max-w-lg rounded-lg px-3 py-1.5",
							)}
							title={props.fileName}
						>
							<p class="truncate font-medium text-xs sm:text-sm">
								{props.fileName}
							</p>
						</div>
						<Button
							aria-label={t("actions.close")}
							class={cn(
								DARK_GLASS_HUD_CLASS,
								"pointer-events-auto size-11 shrink-0 rounded-lg p-0 hover:bg-muted/90 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:size-9",
							)}
							onClick={() => props.onOpenChange(false)}
							size="icon"
							title={t("mediaViewer.closeLightboxShortcutHint")}
							type="button"
							variant="ghost"
						>
							<X aria-hidden="true" size={16} />
						</Button>
					</div>
					<img
						alt={props.fileName}
						class="media-viewer-transform pointer-events-none h-full w-full select-none object-contain motion-safe:transition-transform"
						draggable="false"
						height={props.height}
						onError={(event) => {
							if (
								props.fallbackSrc &&
								event.currentTarget.getAttribute("src") !== props.fallbackSrc
							) {
								event.currentTarget.src = props.fallbackSrc;
							} else {
								props.onError?.();
							}
						}}
						onLoad={() => setPan((current) => clampPan(current))}
						ref={(element) => {
							viewerImage = element;
						}}
						src={props.src}
						width={props.width}
					/>
					<Show when={props.showRegionOverlay !== false}>
						<RegionOverlay enlarged />
					</Show>
					<fieldset
						aria-label={t("mediaViewer.imageControls")}
						class="absolute right-3 bottom-3 z-20 m-0 flex min-w-0 max-w-full flex-col items-end gap-2 border-0 p-0"
						data-media-viewer-controls
					>
						<fieldset
							aria-label={t("mediaViewer.imagePanControls")}
							class={cn(
								DARK_GLASS_HUD_CLASS,
								"m-0 flex min-w-0 items-center gap-0.5 rounded-lg p-1",
							)}
						>
							<For each={PAN_DIRECTIONS}>
								{(direction) => (
									<Button
										aria-label={t("mediaViewer.panImageValue", {
											value0: String(direction.label()),
										})}
										class="size-11 p-0 text-foreground hover:bg-muted/80 hover:text-foreground focus-visible:ring-ring disabled:text-muted-foreground disabled:hover:bg-transparent sm:size-8"
										disabled={zoom() <= 1}
										onClick={() => panImage(direction)}
										size="icon"
										type="button"
										variant="ghost"
									>
										<span aria-hidden="true">{direction.symbol}</span>
									</Button>
								)}
							</For>
						</fieldset>
						<Toolbar
							aria-label={t("mediaViewer.imageZoomControls")}
							class={cn(
								DARK_GLASS_HUD_CLASS,
								"flex items-center gap-0.5 rounded-lg p-1",
							)}
						>
							<ToolbarButton
								aria-label={t("mediaViewer.zoomOut")}
								class={DARK_ICON_BUTTON_CLASS}
								disabled={zoom() <= 1}
								onClick={() => setZoomAroundPoint(zoom() / 1.25)}
							>
								<Minus aria-hidden="true" size={15} />
							</ToolbarButton>
							<ToolbarButton
								aria-label={t("mediaViewer.resetZoomToFit")}
								class="flex min-h-11 min-w-14 items-center justify-center gap-1 rounded-md px-1.5 font-medium text-label-sm text-foreground tabular-nums hover:bg-muted/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
								onClick={resetView}
							>
								<RotateCcw aria-hidden="true" size={12} />
								{zoomPercent()}%
							</ToolbarButton>
							<ToolbarButton
								aria-label={t("mediaViewer.zoomIn")}
								class={DARK_ICON_BUTTON_CLASS}
								disabled={zoom() >= 8}
								onClick={() => setZoomAroundPoint(zoom() * 1.25)}
							>
								<Plus aria-hidden="true" size={15} />
							</ToolbarButton>
							<ToolbarSeparator class="mx-0.5 h-5 w-px shrink-0 bg-border" />
							<ToolbarButton
								aria-label={
									isFullscreen()
										? t("mediaViewer.exitFullscreen")
										: t("mediaViewer.enterFullscreen")
								}
								class={DARK_ICON_BUTTON_CLASS}
								aria-pressed={isFullscreen() ? "true" : "false"}
								onClick={() => void toggleFullscreen()}
							>
								<Show
									when={isFullscreen()}
									fallback={<Maximize2 aria-hidden="true" size={15} />}
								>
									<Minimize2 aria-hidden="true" size={15} />
								</Show>
							</ToolbarButton>
						</Toolbar>
					</fieldset>
					<span aria-live="polite" class="sr-only">
						{t("mediaViewer.zoomValuePercentValue", {
							value0: String(zoomPercent()),
							value1: String(panAnnouncement()),
						})}
					</span>
				</section>
			</DialogContent>
		</Dialog>
	);
}

export function MediaViewer(props: MediaViewerProps) {
	const shortcutPreferences = useDetailShortcutPreferences();
	const mediaSource = createMemo(() => props.source);
	const layerSource = createMemo(() => {
		const load = props.loadPsd;
		return load && props.fileName.toLowerCase().endsWith(".psd")
			? { source: mediaSource(), load }
			: undefined;
	});
	const [layerPreview, setLayerPreview] = createSignal<ResolvedMedia>();
	const [resolvedMedia, setResolvedMedia] = createSignal<ResolvedMedia>();
	const [failure, setFailure] = createSignal<{
		source: MediaViewerProps["source"];
		url?: string;
	}>();
	const [retryCount, setRetryCount] = createSignal(0);
	const currentMedia = createMemo<ResolvedMedia | undefined>(() => {
		const source = mediaSource();
		const preview = layerPreview();
		if (preview?.source === source) return preview;
		const failed = failure();
		if (failed?.source === source) {
			if (
				"url" in source &&
				failed.url === source.url &&
				source.originalUrl &&
				source.originalUrl !== source.url
			)
				return { source, url: source.originalUrl };
			return;
		}
		if ("url" in source) return { source, url: source.url };
		const resolved = resolvedMedia();
		return resolved?.source === source ? resolved : undefined;
	});
	const [isViewerOpen, setIsViewerOpen] = createSignal(false);
	const [loadedUrl, setLoadedUrl] = createSignal<string>();
	const [pendingPlaceholder, setPendingPlaceholder] = createSignal<string>();
	const [placeholderFailed, setPlaceholderFailed] = createSignal<string>();
	const handleMediaError = (media: ResolvedMedia) => {
		if (media !== currentMedia()) return;
		setFailure(media);
		setIsViewerOpen(false);
	};
	let previewImage: HTMLImageElement | undefined;
	let openButton: HTMLButtonElement | undefined;

	createEffect(
		() => props.placeholderUrl,
		() => {
			setPlaceholderFailed(undefined);
		},
	);
	createEffect(
		() => ({ source: mediaSource(), attempt: retryCount() }),
		({ source }, previous) => {
			if (previous) setFailure(undefined);
			setLayerPreview(undefined);
			setIsViewerOpen(false);
			setLoadedUrl(undefined);
			if ("url" in source) return;
			const controller = new AbortController();
			let currentUrl: string | null = null;
			let disposed = false;
			setResolvedMedia(undefined);

			void (async () => {
				try {
					const url = await source.getUrl(controller.signal);
					if (disposed) {
						source.revokeUrl?.(url);
						return;
					}
					currentUrl = url;
					setResolvedMedia({ source, url });
				} catch {
					if (!disposed) setFailure({ source });
				}
			})();

			return () => {
				disposed = true;
				controller.abort();
				if (currentUrl && source.revokeUrl) {
					source.revokeUrl(currentUrl);
				}
			};
		},
	);
	// A prefetched original may already be ready. Only fetch a fallback if
	// the current image still needs one at the next rendering opportunity.
	createEffect(
		() => ({ media: currentMedia(), placeholder: props.placeholderUrl }),
		({ media, placeholder }) => {
			setPendingPlaceholder(undefined);
			if (!placeholder || !media || media.source.type !== "image") return;
			const frame = requestAnimationFrame(() => {
				if (
					previewImage?.complete &&
					previewImage.naturalWidth &&
					previewImage.getAttribute("src") === media.url
				)
					return;
				setPendingPlaceholder(media.url);
			});
			return () => cancelAnimationFrame(frame);
		},
	);
	onSettled(() => {
		// The browser may have finished a server-rendered image before hydration.
		const media = currentMedia();
		if (
			media &&
			"url" in media.source &&
			previewImage?.complete &&
			previewImage.getAttribute("src") === media.url
		) {
			if (previewImage.naturalWidth) setLoadedUrl(media.url);
			else handleMediaError(media);
		}
	});
	const handleKeyDown = (event: KeyboardEvent) => {
		if (
			mediaSource().type !== "image" ||
			!currentMedia() ||
			isViewerOpen() ||
			(event.key !== " " && event.code !== "Space") ||
			shouldIgnoreDetailShortcut(event, {
				ignoreButtons: true,
				preferences: shortcutPreferences,
			})
		) {
			return;
		}
		event.preventDefault();
		setIsViewerOpen(true);
	};
	createEventListener(() => window, "keydown", handleKeyDown);

	return (
		<>
			<section
				class={`group/viewer media-viewer-aspect relative flex min-h-0 min-w-0 max-h-media-detail-stack w-full items-center justify-center overflow-hidden bg-card outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @[50rem]/detail:aspect-auto @[50rem]/detail:h-full @[50rem]/detail:max-h-none ${
					mediaSource().type === "image" && currentMedia()
						? "cursor-zoom-in"
						: ""
				}`}
				data-media-viewer
				style={{
					"--media-aspect":
						props.width && props.height
							? `${props.width} / ${props.height}`
							: "4 / 3",
				}}
			>
				<Switch>
					<Match when={!currentMedia() && failure()?.source !== mediaSource()}>
						<Show
							when={
								mediaSource().type === "image" &&
								props.placeholderUrl &&
								placeholderFailed() !== props.placeholderUrl
									? props.placeholderUrl
									: undefined
							}
							fallback={
								<LoadingRegion
									class="h-full w-full"
									label={t("mediaViewer.loadingPreview")}
								>
									<Skeleton class="h-full w-full rounded-none" />
								</LoadingRegion>
							}
						>
							{(url) => (
								<img
									alt={props.fileName}
									class="pointer-events-none h-full max-h-media-detail-stack w-full select-none object-contain @[50rem]/detail:max-h-none"
									draggable="false"
									height={props.height}
									onError={() => setPlaceholderFailed(url())}
									src={url()}
									width={props.width}
								/>
							)}
						</Show>
					</Match>
					<Match when={!currentMedia()?.url}>
						<div class="flex h-full w-full flex-col items-center justify-center gap-3 bg-muted px-6 text-center text-muted-foreground">
							<p class="text-sm font-medium text-foreground">
								{mediaSource().type === "video"
									? t("mediaViewer.videoPreviewUnavailable")
									: mediaSource().type === "audio"
										? t("mediaViewer.audioPreviewUnavailable")
										: t("mediaViewer.imagePreviewUnavailable")}
							</p>
							<p
								class="max-w-image-preview truncate rounded-md border border-current/20 px-4 py-1.5 text-xs"
								title={props.fileName}
							>
								{props.fileName}
							</p>
							<Button
								class="min-h-11 sm:min-h-9"
								onClick={() => setRetryCount((count) => count + 1)}
								size="sm"
								type="button"
								variant="outline"
							>
								{t("actions.retry")}
							</Button>
						</div>
					</Match>
					<Match when={mediaSource().type === "video"}>
						<Show keyed when={currentMedia()}>
							{(media) => (
								<VideoPlayer
									fileName={props.fileName}
									onError={() => handleMediaError(media)}
									src={media.url}
								/>
							)}
						</Show>
					</Match>
					<Match when={mediaSource().type === "audio"}>
						<Show keyed when={currentMedia()}>
							{(media) => (
								<AudioPreview
									onError={() => handleMediaError(media)}
									src={media.url}
								/>
							)}
						</Show>
					</Match>
					<Match when={true}>
						<Show keyed when={currentMedia()}>
							{(media) => (
								<button
									aria-label={t("mediaViewer.openValueImageViewer", {
										value0: String(props.fileName),
									})}
									class="relative h-full max-h-media-detail-stack w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @[50rem]/detail:max-h-none"
									onClick={() => setIsViewerOpen(true)}
									ref={(element) => {
										openButton = element;
									}}
									title={t("mediaViewer.openLightboxShortcutHint")}
									type="button"
								>
									<Show
										when={
											props.placeholderUrl &&
											media !== layerPreview() &&
											pendingPlaceholder() === media.url &&
											loadedUrl() !== media.url &&
											placeholderFailed() !== props.placeholderUrl
										}
									>
										<img
											alt=""
											aria-hidden="true"
											class="pointer-events-none absolute inset-0 h-full max-h-media-detail-stack w-full select-none object-contain @[50rem]/detail:max-h-none"
											draggable="false"
											height={props.height}
											onError={() => setPlaceholderFailed(props.placeholderUrl)}
											src={props.placeholderUrl}
											width={props.width}
										/>
									</Show>
									<img
										alt={props.fileName}
										class="pointer-events-none relative h-full max-h-media-detail-stack w-full select-none object-contain @[50rem]/detail:max-h-none"
										draggable="false"
										fetchpriority="high"
										height={props.height}
										onError={() => handleMediaError(media)}
										onLoad={() => setLoadedUrl(media.url)}
										ref={(el) => {
											previewImage = el;
										}}
										src={media.url}
										width={props.width}
									/>
								</button>
							)}
						</Show>
					</Match>
				</Switch>
				<Show when={currentMedia()?.source.type === "image"}>
					<RegionOverlay />
				</Show>
				<Show keyed when={layerSource()}>
					{({ source, load }) => (
						<PsdLayers
							load={load}
							onPreview={(url) =>
								setLayerPreview(url ? { source, url } : undefined)
							}
						/>
					)}
				</Show>
			</section>
			<Show keyed when={currentMedia()}>
				{(media) => (
					<ImageLightboxDialog
						open={isViewerOpen()}
						onOpenChange={setIsViewerOpen}
						src={
							("url" in media.source && media.source.originalUrl) || media.url
						}
						fallbackSrc={media.url}
						fileName={props.fileName}
						width={props.width}
						height={props.height}
						returnFocusTo={() => openButton}
						onError={() => handleMediaError(media)}
					/>
				)}
			</Show>
		</>
	);
}
