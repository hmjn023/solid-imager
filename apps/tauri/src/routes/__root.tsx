import { mediaSourceInfoSchema } from "@solid-imager/core/sources";
import { t } from "@solid-imager/i18n";
import { subscribeAllSourceEvents } from "~/hooks/use-media-source-events";
import { useSourcesPage } from "@solid-imager/ui/sources";
import { ApiActivityIndicator } from "@solid-imager/ui/api-activity-indicator";
import { AppShell } from "@solid-imager/ui/app-shell";
import { useJobsQueryEvents } from "@solid-imager/ui/jobs";
import { MediaContentAccessContext } from "@solid-imager/ui/media-actions";
import {
	type DeletedMediaIdentity,
	MediaRuntimeContext,
} from "@solid-imager/ui/media-runtime";
import { jobsQueryKeys, useObservedQuery } from "@solid-imager/ui/query";
import {
	RoutePendingScreen,
	RouteTransitionIndicator,
} from "@solid-imager/ui/router-status";
import { Loading } from "solid-js";
import { ShortcutPreferencesProvider } from "@solid-imager/ui/shortcuts";
import { Toaster } from "@solid-imager/ui/toast";
import { triggerBlobDownload } from "@solid-imager/ui/utils";
import { type QueryClient, useQueryClient } from "@tanstack/solid-query";
import {
	createRootRouteWithContext,
	Outlet,
	useNavigate,
	useRouter,
} from "@tanstack/solid-router";
import { getCollections, refetchCollection } from "~/collections";
import { observeSources } from "~/collections/live-sources";
import { collectionQueryKeys } from "~/collections/query-keys";
import { PendingDownloadsIndicator } from "~/components/imports/pending-downloads-indicator";
import { ThumbnailImage } from "~/components/media/thumbnail-image";
import { useBatchJobEvents } from "~/hooks/use-batch-job-events";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import { getApiDocsUrl } from "~/infrastructure/settings/server-settings";
import {
	buildMediaContentUrl,
	getThumbnailResource,
} from "~/infrastructure/media/thumbnail-runtime";
import { getApiFetch } from "~/infrastructure/tauri-fetch-helpers";
import {
	createMediaSource,
	deleteMediaSource,
	syncMediaSources,
	updateMediaSource,
} from "~/infrastructure/api-clients/sources-api";
import {
	allCharactersQueryOptions,
	allIpsQueryOptions,
	allProjectsQueryOptions,
	projectsForMediaQueryOptions,
} from "~/queries";

type AppRouterContext = { queryClient: QueryClient };

const JOBS_BADGE_STALE_MS = 15_000;

export const Route = createRootRouteWithContext<AppRouterContext>()({
	component: RootRouteComponent,
});

function RootRouteComponent() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const router = useRouter();
	const { sources } = getCollections();
	const sourceCollection = observeSources(sources);
	useJobsQueryEvents((signal) => orpc.jobs.events(undefined, { signal }));
	// Job events can refresh both counts while the first route is rendering.
	// The sidebar can show the latest cached counts until the refresh settles.
	const observeJobsBadge = (status: "active" | "failed") =>
		useObservedQuery(() => ({
			queryKey: [...jobsQueryKeys.all(), "badge", status],
			meta: { showGlobalActivity: false },
			queryFn: ({ signal }) =>
				orpc.jobs.list({ status, limit: 1, offset: 0 }, { signal }),
			staleTime: JOBS_BADGE_STALE_MS,
			select: (response) => response.total,
		}));
	const activeJobsBadge = observeJobsBadge("active");
	const failedJobsBadge = observeJobsBadge("failed");
	const jobsCounts = () => ({
		active: activeJobsBadge().data ?? 0,
		failed: failedJobsBadge().data ?? 0,
	});
	const sourceData = () => {
		const { rows: cachedSources, isReady } = sourceCollection();
		return cachedSources.length > 0 || (isReady && !sources.utils.isError)
			? cachedSources
			: [];
	};
	const sourcePage = useSourcesPage({
		actions: {
			createMediaSource: async (data: unknown) => {
				const result = await createMediaSource(
					mediaSourceInfoSchema.assert(data),
				);
				await refetchCollection(sources);
				return result;
			},
			updateMediaSource: async (id: string, data: unknown) => {
				const result = await updateMediaSource(
					id,
					mediaSourceInfoSchema.assert(data),
				);
				await refetchCollection(sources);
				return result;
			},
			deleteMediaSource: async (id: string) => {
				const result = await deleteMediaSource(id);
				await refetchCollection(sources);
				return result;
			},
			syncMediaSources: async (ids: string[]) => {
				const result = await syncMediaSources(ids);
				await refetchCollection(sources);
				return result;
			},
		},
		queryClient,
		invalidateQueryKey: collectionQueryKeys.sources(),
		registerEvents: subscribeAllSourceEvents,
		getSourceIds: () =>
			sourceData()
				.map((source) => source.id ?? source.name)
				.filter((id): id is string => Boolean(id)),
	});

	const mediaRuntime = {
		contentUrl: buildMediaContentUrl,
		thumbnailUrl: getThumbnailResource,
		client: orpc,
		renderThumbnail: (thumbnailProps: Parameters<typeof ThumbnailImage>[0]) => (
			<ThumbnailImage {...thumbnailProps} />
		),
		downloadMedia: async (media: {
			id: string;
			mediaSourceId: string;
			fileName: string;
		}) => {
			const response = await getApiFetch()(
				buildMediaContentUrl(media.mediaSourceId, media.id),
			);
			if (!response.ok) {
				throw new Error(
					t("mediaViewer.failedToFetchMediaValue", {
						value0: String(response.status),
					}),
				);
			}
			const blob = await response.blob();
			triggerBlobDownload(blob, media.fileName);
		},
		fetchUploadBlob: async (url: string) => {
			const response = await fetch(url);
			if (!response.ok) {
				throw new Error(
					t("uploadMediaModalContent.failedToFetchURLValue", {
						value0: String(response.status),
					}),
				);
			}
			return response.blob();
		},
		openJobs: (jobId?: string) => {
			void navigate({ to: "/jobs", search: jobId ? { jobId } : {} });
		},
		onAfterDeleteMedia: async (media: DeletedMediaIdentity) => {
			const deletedLocation = router.buildLocation({
				to: "/sources/$mediaSourceId/$mediaId",
				params: { mediaSourceId: media.mediaSourceId, mediaId: media.id },
			});
			// Leave the viewer alone when the user already moved to another media.
			if (
				router.history.location.pathname.replace(/\/$/, "") !==
				deletedLocation.pathname.replace(/\/$/, "")
			) {
				return;
			}
			await navigate({
				params: { mediaSourceId: media.mediaSourceId },
				replace: true,
				to: "/sources/$mediaSourceId",
			});
		},
		useBatchJobEvents,
		queries: {
			allCharactersQueryOptions,
			allIpsQueryOptions,
			allProjectsQueryOptions,
			projectsForMediaQueryOptions,
		},
	};

	return (
		<ShortcutPreferencesProvider>
			<Toaster />
			<MediaRuntimeContext value={mediaRuntime}>
				<AppShell
					apiDocsHref={getApiDocsUrl()}
					jobsCounts={jobsCounts}
					mediaSources={sourceData}
					onNavigate={(to) => void navigate({ to })}
					renderPendingDownloadsIndicator={(compact) => (
						<PendingDownloadsIndicator compact={compact()} />
					)}
					sourcePage={sourcePage}
					statusIndicator={<RouteTransitionIndicator />}
					serverConnectionsHref="/servers"
				>
					<ApiActivityIndicator />
					<MediaContentAccessContext
						value={{
							getUrl: buildMediaContentUrl,
							fetchContent: (url) => getApiFetch()(url),
						}}
					>
						<Loading fallback={<RoutePendingScreen />}>
							<Outlet />
						</Loading>
					</MediaContentAccessContext>
				</AppShell>
			</MediaRuntimeContext>
		</ShortcutPreferencesProvider>
	);
}
