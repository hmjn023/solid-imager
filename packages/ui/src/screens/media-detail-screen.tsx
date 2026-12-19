import { RegionOverlayProvider } from "../media/region-overlay";
import { t } from "@solid-imager/i18n";
import { Loading, Show } from "solid-js";
import { MediaDetailLayout } from "../media/media-detail-layout";
import { MediaDetailSkeleton } from "../media/media-detail-skeleton";
import { LoadingRegion } from "../primitives/skeleton";
import type { MediaDetailScreenProps as MediaDetailScreenBaseProps } from "./media-detail-screen.types";
import { MediaDetailScreenController } from "./media-detail-screen-core";

export { RelatedMedia, type RelatedMediaProps } from "../media/related-media";

export type MediaDetailScreenProps = MediaDetailScreenBaseProps & {
	renderHeader?: (
		media: Parameters<MediaDetailScreenProps["renderMediaViewer"]>[0],
		isUpdating: import("solid-js").Accessor<boolean>,
		onUpdate: () => void,
		sourceRootPath: string | undefined,
		isTransitioning: import("solid-js").Accessor<boolean>,
	) => import("@solidjs/web").JSX.Element;
};

export function MediaDetailScreen(props: MediaDetailScreenProps) {
	const renderPending = () => (
		<LoadingRegion
			class="h-full min-h-0"
			label={t("mediaDetailScreen.loadingMediaDetails")}
		>
			<MediaDetailSkeleton />
		</LoadingRegion>
	);
	return (
		<div class="flex h-full min-h-0 w-full flex-col bg-background">
			<Loading fallback={renderPending()}>
				<RegionOverlayProvider>
					<MediaDetailScreenController
						{...props}
						renderData={(data) => (
							<MediaDetailLayout
								switchDetailsOnMobile
								inert={data.isTransitioning()}
								header={props.renderHeader?.(
									data.details,
									data.isUpdating,
									() => void data.onUpdate(),
									data.sourceRootPath,
									data.isTransitioning,
								)}
								viewer={props.renderMediaViewer(
									data.details,
									data.sourceRootPath,
								)}
								related={props.renderRelatedMedia?.(data.details)}
								sidebar={
									<Show
										keyed
										when={`${data.details.mediaSourceId}/${data.details.id}`}
									>
										{props.renderMediaSidebar(
											data.details,
											data.isUpdating,
											() => void data.onUpdate(),
											data.sourceRootPath,
										)}
									</Show>
								}
							/>
						)}
						renderPending={renderPending}
					/>
				</RegionOverlayProvider>
			</Loading>
		</div>
	);
}
