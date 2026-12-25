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
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../primitives/tabs";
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

function MediaDetailBody(props: {
	data: MediaDetailDataRenderProps;
	screenProps: MediaDetailScreenProps;
}) {
	const workspace = useRegionWorkspace();
	const activeTab = () => workspace?.activeTab() ?? "media";
	const regionCount = () => workspace?.registeredRows().length ?? 0;

	const viewer = () =>
		props.screenProps.renderMediaViewer(
			props.data.details,
			props.data.sourceRootPath,
		);
	const layout = () => (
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
						<TabsList
							aria-label={t("mediaDetailLayout.metadata")}
							class="border-b-0"
						>
							<TabsTrigger value="media">{t("configScreen.media")}</TabsTrigger>
							<TabsTrigger value="regions" class="gap-1.5">
								<span>{t("regions.title")}</span>
								<Show when={regionCount() > 0}>
									<span class="rounded-full bg-muted px-1.5 py-0.5 text-xs tabular-nums">
										{regionCount()}
									</span>
								</Show>
							</TabsTrigger>
						</TabsList>
					</div>
				) : undefined
			}
			viewer={
				workspace ? (
					<>
						<TabsContent value="media" class="mt-0 h-full">
							{viewer()}
						</TabsContent>
						<TabsContent value="regions" class="mt-0 h-full">
							<RegionWorkspace />
						</TabsContent>
					</>
				) : (
					viewer()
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
	if (!workspace) return layout();
	return (
		<Tabs
			class="contents"
			variant="underline"
			activationMode="manual"
			value={activeTab()}
			onChange={(value) => {
				if (value === "media" || value === "regions")
					workspace.switchTab(value);
			}}
		>
			{layout()}
		</Tabs>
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
