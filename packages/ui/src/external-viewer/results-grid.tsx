import RotateCcw from "@lucide/solid/icons/rotate-ccw";
import { t } from "@solid-imager/i18n";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { Button } from "../primitives/button";
import { MediaGridTile } from "../media/media-grid-item";
import { isPlainPrimaryClick } from "../media/media-grid-item-link";
import {
	HIGH_PRIORITY_THUMBNAILS,
	MediaTileGrid,
	type MediaGridAnchor,
	type MediaGridHandle,
} from "../media/media-tile-grid";
import {
	ThumbnailImage,
	type StaticThumbnailSource,
} from "../media/thumbnail-image";

function appendRetryParam(url: string, attempt: number): string {
	if (attempt <= 0 || !/^https?:/i.test(url)) return url;
	try {
		const parsed = new URL(url);
		parsed.searchParams.set("_retry", String(attempt));
		return parsed.href;
	} catch {
		return url;
	}
}

function withRetryAttempt(
	source: StaticThumbnailSource | null,
	attempt: number,
): StaticThumbnailSource | null {
	if (!source || attempt <= 0) return source;
	const srcSet = source.srcSet
		?.split(",")
		.map((entry) => {
			const trimmed = entry.trim();
			const space = trimmed.search(/\s+/);
			if (space < 0) return appendRetryParam(trimmed, attempt);
			return (
				appendRetryParam(trimmed.slice(0, space), attempt) +
				trimmed.slice(space)
			);
		})
		.join(", ");
	return {
		url: appendRetryParam(source.url, attempt),
		...(srcSet ? { srcSet } : {}),
		...(source.fallbackUrl
			? { fallbackUrl: appendRetryParam(source.fallbackUrl, attempt) }
			: {}),
	};
}

export type ViewerGridItemDescription = {
	title: string;
	info: string;
	thumbnail: StaticThumbnailSource | null;
	width?: number;
	height?: number;
	badge?: string;
	selection?: { checked: boolean; unavailable?: string; toggle: () => void };
};

export type ViewerGridAnchor = MediaGridAnchor<number>;
export type ViewerGridHandle = Pick<
	MediaGridHandle<number>,
	"getAnchor" | "restoreAnchor"
> & {
	focusPost(id: number): Promise<boolean>;
};

type ViewerResultsGridProps<T extends { id: number }> = {
	posts: readonly T[];
	describe: (post: T) => ViewerGridItemDescription;
	postHref: (id: number) => string;
	onOpenPost: (id: number) => void;
	onGridReady?: (handle: ViewerGridHandle | undefined) => void;
};

export function ViewerResultsGrid<T extends { id: number }>(
	props: ViewerResultsGridProps<T>,
) {
	return (
		<MediaTileGrid
			items={props.posts}
			eagerCount={HIGH_PRIORITY_THUMBNAILS}
			enableVirtualization
			itemAspectRatio={4 / 3}
			scrollMode="element"
			onReady={(handle) =>
				props.onGridReady?.(
					handle && {
						getAnchor: handle.getAnchor,
						restoreAnchor: handle.restoreAnchor,
						focusPost: handle.focusItem,
					},
				)
			}
			renderItem={(post, imageLoadPolicy) => {
				const item = createMemo(() => props.describe(post));
				const [failed, setFailed] = createSignal(false);
				const [retryAttempt, setRetryAttempt] = createSignal(0);
				createEffect(
					() => `${post.id}:${item().thumbnail?.url ?? ""}`,
					() => {
						setFailed(false);
						setRetryAttempt(0);
					},
				);
				const thumbnailSource = createMemo(() =>
					withRetryAttempt(item().thumbnail, retryAttempt()),
				);
				const canRetry = () => failed() && Boolean(item().thumbnail);
				const handleRetry = (event: MouseEvent) => {
					event.preventDefault();
					event.stopPropagation();
					setFailed(false);
					setRetryAttempt((attempt) => attempt + 1);
				};
				return (
					<div class="relative w-full">
						<MediaGridTile
							id={String(post.id)}
							isBulkSelectMode={!!item().selection}
							isSelected={item().selection?.checked}
							title={item().title}
							info={item().info}
							width={item().width}
							height={item().height}
							href={props.postHref(post.id)}
							hasThumbnail={!!item().thumbnail}
							imageLoadPolicy={imageLoadPolicy}
							fallbackLabel={t("importReviewModal.noPreview")}
							linkComponent={(link) => (
								<Show
									when={!!item().selection}
									fallback={
										<a
											class={link.class}
											data-media-id={link["data-media-id"]}
											href={link.href}
											aria-label={item().title + t("resultsGrid.open")}
											onClick={(event) => {
												if (!isPlainPrimaryClick(event)) return;
												event.preventDefault();
												props.onOpenPost(post.id);
											}}
										>
											{link.children}
										</a>
									}
								>
									<button
										type="button"
										class={link.class}
										data-media-id={link["data-media-id"]}
										aria-label={item().title}
										aria-pressed={item().selection?.checked ? "true" : "false"}
										disabled={!!item().selection?.unavailable}
										onClick={() => item().selection?.toggle()}
									>
										{link.children}
										<Show when={item().selection?.unavailable}>
											{(reason) => (
												<span class="absolute inset-0 z-10 flex items-center justify-center bg-background/80 p-2 text-center text-xs text-foreground">
													{reason()}
												</span>
											)}
										</Show>
									</button>
								</Show>
							)}
							renderThumbnail={(thumbnail) => (
								<ThumbnailImage
									{...thumbnail}
									referrerPolicy="no-referrer"
									showErrorIcon={failed()}
									showLoadingShimmer
									onTerminalError={() => setFailed(true)}
									fallback={
										failed()
											? t("resultsGrid.thumbnailLoadFailed")
											: t("importReviewModal.noPreview")
									}
									source={thumbnailSource()}
								/>
							)}
						/>
						<Show
							when={
								!item().selection?.unavailable && !canRetry() && item().badge
							}
						>
							{(badge) => (
								<span
									aria-hidden="true"
									class="pointer-events-none absolute top-2 right-2 z-10 rounded-full bg-foreground/75 px-1.5 py-0.5 font-medium text-background text-label-sm leading-none tabular-nums"
								>
									{badge()}
								</span>
							)}
						</Show>
						<Show when={canRetry()}>
							<Button
								aria-label={t("resultsGrid.retryThumbnail")}
								class={`absolute top-2 ${item().selection ? "right-2" : "left-2"} z-20 h-7 gap-1 rounded-md border border-border bg-background/90 px-2 text-foreground text-label-sm shadow-sm backdrop-blur-sm hover:bg-background`}
								onClick={handleRetry}
								size="sm"
								title={t("resultsGrid.retryThumbnail")}
								type="button"
								variant="outline"
							>
								<RotateCcw aria-hidden="true" size={12} />
								<span>{t("actions.retry")}</span>
							</Button>
						</Show>
					</div>
				);
			}}
		/>
	);
}
