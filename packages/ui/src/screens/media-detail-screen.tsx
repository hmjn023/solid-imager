import { RegionOverlayProvider } from "../media/region-overlay";
import { MediaRuntimeContext } from "../media/media-runtime-context";
import { RegionWorkspace } from "../media/region-workspace";
import {
	RegionWorkspaceProvider,
	useRegionWorkspace,
} from "../media/region-workspace-context";
import { t } from "@solid-imager/i18n";
import { Loading, Show, useContext } from "solid-js";
import {
	MediaDetailLayout,
	MediaDetailPlaceholderContext,
} from "../media/media-detail-layout";
import { MediaDetailSkeleton } from "../media/media-detail-skeleton";
import { LoadingRegion } from "../primitives/skeleton";
import type {
	MediaDetailDataRenderProps,
	MediaDetailScreenProps as MediaDetailScreenBaseProps,
} from "./media-detail-screen.types";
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

const DETAIL_TAB_CLASS =
	"relative -mb-px inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap border-transparent border-b-2 bg-transparent px-3 py-2 font-medium text-muted-foreground text-sm ring-offset-background transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[selected]:border-primary data-[selected]:text-primary sm:min-h-9";

function MediaDetailBody(props: {
	data: MediaDetailDataRenderProps;
	screenProps: MediaDetailScreenProps;
}) {
	const workspace = useRegionWorkspace();
	const activeTab = () => workspace?.activeTab() ?? "media";
	const regionCount = () => workspace?.registeredRows().length ?? 0;

	return (
		<MediaDetailLayout
			switchDetailsOnMobile
			inert={props.data.isTransitioning()}
			header={props.screenProps.renderHeader?.(
				props.data.details,
				props.data.isUpdating,
				() => void props.data.onUpdate(),
				props.data.sourceRootPath,
				props.data.isTransitioning,
			)}
			tabs={
				workspace ? (
					<div class="shrink-0 border-b border-border bg-card px-4">
						<div
							role="tablist"
							aria-label={t("mediaDetailLayout.metadata")}
							class="inline-flex max-w-full items-center gap-1"
						>
							<button
								type="button"
								role="tab"
								aria-selected={activeTab() === "media" ? "true" : "false"}
								data-selected={activeTab() === "media" ? "" : undefined}
								class={DETAIL_TAB_CLASS}
								onClick={() => workspace.switchTab("media")}
							>
								{t("configScreen.media")}
							</button>
							<button
								type="button"
								role="tab"
								aria-selected={activeTab() === "regions" ? "true" : "false"}
								data-selected={activeTab() === "regions" ? "" : undefined}
								class={DETAIL_TAB_CLASS}
								onClick={() => workspace.switchTab("regions")}
							>
								<span>{t("regions.title")}</span>
								<Show when={regionCount() > 0}>
									<span class="rounded-full bg-muted px-1.5 py-0.5 text-xs tabular-nums">
										{regionCount()}
									</span>
								</Show>
							</button>
						</div>
					</div>
				) : undefined
			}
			viewer={
				activeTab() === "regions" ? (
					<RegionWorkspace />
				) : (
					props.screenProps.renderMediaViewer(
						props.data.details,
						props.data.sourceRootPath,
					)
				)
			}
			related={
				activeTab() === "media"
					? props.screenProps.renderRelatedMedia?.(props.data.details)
					: undefined
			}
			sidebar={
				<MediaDetailPlaceholderContext
					value={props.data.isPlaceholder ?? (() => false)}
				>
					<Show
						keyed
						when={`${props.data.details.mediaSourceId}/${props.data.details.id}`}
					>
						{props.screenProps.renderMediaSidebar(
							props.data.details,
							props.data.isUpdating,
							() => void props.data.onUpdate(),
							props.data.sourceRootPath,
						)}
					</Show>
				</MediaDetailPlaceholderContext>
			}
		/>
	);
}

export function MediaDetailScreen(props: MediaDetailScreenProps) {
	const runtime = useContext(MediaRuntimeContext);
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
						renderData={(data) =>
							runtime ? (
								<Show
									when={data.details.mediaType === "image"}
									fallback={<MediaDetailBody data={data} screenProps={props} />}
								>
									<RegionWorkspaceProvider
										media={() => data.details}
										runtime={runtime}
										onUpdate={() => void data.onUpdate()}
									>
										<MediaDetailBody data={data} screenProps={props} />
									</RegionWorkspaceProvider>
								</Show>
							) : (
								<MediaDetailBody data={data} screenProps={props} />
							)
						}
						renderPending={renderPending}
					/>
				</RegionOverlayProvider>
			</Loading>
		</div>
	);
}
