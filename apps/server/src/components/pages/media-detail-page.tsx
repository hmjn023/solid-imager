import { t } from "@solid-imager/i18n";
import { MediaDetailHeader } from "@solid-imager/ui/media-detail-header";
import type { MediaDetails } from "@solid-imager/core/media";
import { readQueryData } from "@solid-imager/ui/query";
import {
	MediaDetailScreen,
	RelatedMedia,
} from "@solid-imager/ui/screens/media-detail";
import { useQuery } from "@tanstack/solid-query";
import { ClientOnly } from "@tanstack/solid-router";
import { type Accessor, Show } from "solid-js";
import { MediaActions } from "~/components/media/media-actions";
import { MediaSidebar } from "~/components/media/media-sidebar";
import { MediaViewer } from "~/components/media/media-viewer";
import { ThumbnailImage } from "~/components/media/thumbnail-image";
import { createServerTransport } from "~/hooks/use-media-source-events";
import { useWorkspaceView } from "~/presentation/workspace-view";
import {
	mediaDetailsQueryOptions,
	mediaSourcesQueryOptions,
	relatedMediaQueryOptions,
} from "~/infrastructure/api-clients/queries";

export function MediaDetailPage(props: {
	mediaId: Accessor<string>;
	mediaSourceId: Accessor<string>;
}) {
	const routeKey = () => `${props.mediaSourceId()}:${props.mediaId()}`;
	return (
		<Show keyed when={routeKey()}>
			{(key) => {
				const [mediaSourceId, mediaId] = key.split(":");
				return (
					<MediaContent
						mediaId={() => mediaId}
						mediaSourceId={() => mediaSourceId}
					/>
				);
			}}
		</Show>
	);
}

function MediaContent(props: {
	mediaId: Accessor<string>;
	mediaSourceId: Accessor<string>;
}) {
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
			renderHeader={(media, _isUpdating, onUpdate) => (
				<MediaDetailHeader
					media={media}
					onUpdate={() => onUpdate()}
					renderActions={(actionMedia, actionOnUpdate) => (
						<ClientOnly>
							<MediaActions media={actionMedia} onUpdate={actionOnUpdate} />
						</ClientOnly>
					)}
					sourceName={sourceName()}
				/>
			)}
			renderMediaSidebar={(media, isUpdating, onUpdate) => (
				<ClientOnly>
					<MediaSidebar
						isUpdating={isUpdating}
						media={media}
						onUpdate={onUpdate}
					/>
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

function ObservedMediaViewer(props: { media: MediaDetails }) {
	useWorkspaceView(() => ({ kind: "media", media: props.media }));
	return <MediaViewer media={props.media} />;
}
