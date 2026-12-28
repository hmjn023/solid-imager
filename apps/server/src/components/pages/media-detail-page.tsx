import { GenerationButton } from "../media/generation-dialog";
import { GenerationPresets } from "../media/generation-presets";
import {
	ConnectedMediaActions as MediaActions,
	ConnectedMediaSidebar as MediaSidebar,
} from "@solid-imager/ui/connected-media";
import { mediaContentPath } from "@solid-imager/core/http";
import { readMediaContext } from "@solid-imager/ui/media-context";
import { t } from "@solid-imager/i18n";
import { MediaDetailHeader } from "@solid-imager/ui/media-detail-header";
import type { MediaDetails } from "@solid-imager/core/media";
import { readQueryData } from "@solid-imager/ui/query";
import {
	MediaDetailScreen,
	RelatedMedia,
} from "@solid-imager/ui/screens/media-detail";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { ClientOnly } from "@tanstack/solid-router";
import {
	type Accessor,
	type ParentProps,
	Show,
	createEffect,
	createSignal,
	onCleanup,
	onSettled,
} from "solid-js";
import { MediaViewer } from "~/components/media/media-viewer";
import { ThumbnailImage } from "~/components/media/thumbnail-image";
import { createServerTransport } from "~/hooks/use-media-source-events";
import { useWorkspaceView } from "~/presentation/workspace-view";
import {
	mediaDetailsQueryOptions,
	mediaSourcesQueryOptions,
	relatedMediaQueryOptions,
} from "~/infrastructure/api-clients/queries";

// Let the selected image paint before mounting the metadata editor. The
// keyed sidebar owner disposes this work when another image replaces it.
function AfterPreviewFrame(props: ParentProps) {
	const [ready, setReady] = createSignal(false);
	onSettled(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const frame = requestAnimationFrame(() => {
			timer = setTimeout(() => setReady(true), 0);
		});
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
		};
	});
	return <Show when={ready()}>{props.children}</Show>;
}

export function MediaDetailPage(props: {
	mediaId: Accessor<string>;
	mediaSourceId: Accessor<string>;
}) {
	useAdjacentMediaPrefetch(props.mediaId, props.mediaSourceId);
	const mediaSources = useQuery(mediaSourcesQueryOptions);
	const transport = createServerTransport(props.mediaSourceId);
	const sourceName = () =>
		readQueryData(mediaSources)?.find(
			(source) => source.id === props.mediaSourceId(),
		)?.name ?? t("mediaDetail.defaultSourceName");

	return (
		<MediaDetailScreen
			mediaDetailsQueryOptions={mediaDetailsQueryOptions}
			mediaId={props.mediaId}
			mediaSourceId={props.mediaSourceId}
			renderHeader={(
				media,
				_isUpdating,
				onUpdate,
				_sourceRootPath,
				isTransitioning,
			) => (
				<MediaDetailHeader
					isTransitioning={isTransitioning}
					media={media}
					onUpdate={() => onUpdate()}
					renderActions={(actionMedia, actionOnUpdate) => (
						<ClientOnly>
							<Show when={actionMedia.mediaType === "image"}>
								<GenerationButton media={actionMedia} />
							</Show>
							<GenerationPresets media={actionMedia} />
							<MediaActions media={actionMedia} onUpdate={actionOnUpdate} />
						</ClientOnly>
					)}
					sourceName={sourceName()}
				/>
			)}
			renderMediaSidebar={(media, isUpdating, onUpdate) => (
				<ClientOnly>
					<AfterPreviewFrame>
						<MediaSidebar
							isUpdating={isUpdating}
							media={media}
							onUpdate={onUpdate}
						/>
					</AfterPreviewFrame>
				</ClientOnly>
			)}
			renderMediaViewer={(media) => <ObservedMediaViewer media={media} />}
			renderRelatedMedia={(media) => (
				<ClientOnly>
					<RelatedMedia
						media={media}
						queryOptions={relatedMediaQueryOptions}
						renderThumbnail={(thumbnailProps) => (
							<ThumbnailImage {...thumbnailProps} />
						)}
					/>
				</ClientOnly>
			)}
			transport={transport()}
		/>
	);
}

const ADJACENT_IMAGES = 2;
const MAX_PREFETCH_BYTES = 12 * 1024 * 1024;

function useAdjacentMediaPrefetch(
	mediaId: Accessor<string>,
	sourceId: Accessor<string>,
) {
	const queryClient = useQueryClient();
	const [mounted, setMounted] = createSignal(false);
	onSettled(() => {
		setMounted(true);
	});
	let disposed = false;
	const warmed = new Set<string>();
	createEffect(
		() => (mounted() ? { id: mediaId(), sourceId: sourceId() } : undefined),
		(current) => {
			if (!current) return;
			const context = readMediaContext();
			if (!context || document.visibilityState !== "visible") return;
			if (
				"connection" in navigator &&
				(navigator.connection as { saveData?: boolean })?.saveData
			)
				return;
			const index = context.items.findIndex(
				(item) =>
					item.id === current.id && item.mediaSourceId === current.sourceId,
			);
			if (index < 0) return;
			const adjacent = context.items.slice(
				Math.max(0, index - ADJACENT_IMAGES),
				index + ADJACENT_IMAGES + 1,
			);
			for (const item of adjacent) {
				if (item.id === current.id) continue;
				void queryClient
					.query(mediaDetailsQueryOptions(item.mediaSourceId, item.id))
					.then(
						(detail) => {
							if (
								disposed ||
								mediaId() !== current.id ||
								sourceId() !== current.sourceId ||
								detail.mediaType !== "image" ||
								!detail.fileSize ||
								detail.fileSize > MAX_PREFETCH_BYTES
							)
								return;
							const url = mediaContentPath(
								detail.mediaSourceId,
								detail.id,
								detail.modifiedAt,
							);
							if (warmed.has(url)) return;
							if (warmed.size >= 24) {
								const oldest = warmed.values().next().value;
								if (oldest) warmed.delete(oldest);
							}
							warmed.add(url);
							const image = new Image();
							image.fetchPriority = "low";
							image.src = url;
							void image.decode().catch(() => {
								warmed.delete(url);
							});
						},
						() => undefined,
					);
			}
		},
	);
	onCleanup(() => {
		disposed = true;
	});
}

function ObservedMediaViewer(props: { media: MediaDetails }) {
	useWorkspaceView(() => ({ kind: "media", media: props.media }));
	return <MediaViewer media={props.media} />;
}
