import { searchState, setSearchState } from "@solid-imager/ui/search/state";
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
import {
	jobsQueryKeys,
	searchQueryKeys,
	sourceMediaQueryKeys,
	readQueryData,
	useObservedQuery,
} from "@solid-imager/ui/query";
import {
	RoutePendingScreen,
	RouteTransitionIndicator,
} from "@solid-imager/ui/router-status";
import { Loading } from "solid-js";
import { ShortcutPreferencesProvider } from "@solid-imager/ui/shortcuts";
import { Toaster, toast } from "@solid-imager/ui/toast";
import { triggerBlobDownload } from "@solid-imager/ui/utils";
import {
	type QueryClient,
	useQuery,
	useQueryClient,
} from "@tanstack/solid-query";
import {
	createRootRouteWithContext,
	Outlet,
	useNavigate,
	useRouter,
} from "@tanstack/solid-router";
import { PendingDownloadsIndicator } from "~/components/imports/pending-downloads-indicator";
import { ThumbnailImage } from "~/components/media/thumbnail-image";
import { useBatchJobEvents } from "~/hooks/use-batch-job-events";
import { desktop, orpc } from "~/orpc-client";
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
	mediaSourcesQueryOptions,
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
	const mediaSources = useQuery(mediaSourcesQueryOptions);
	useJobsQueryEvents((signal) => orpc.jobs.events(undefined, { signal }));
	const badge = useObservedQuery(() => ({
		queryKey: [...jobsQueryKeys.all(), "badge"],
		meta: { showGlobalActivity: false },
		queryFn: ({ signal }) => orpc.jobs.badge(undefined, { signal }),
		staleTime: JOBS_BADGE_STALE_MS,
	}));
	const jobsCounts = () => badge().data ?? { active: 0, failed: 0 };
	const sourceData = () => readQueryData(mediaSources) ?? [];
	const sourcePage = useSourcesPage({
		actions: {
			createMediaSource: (data: unknown) =>
				createMediaSource(mediaSourceInfoSchema.assert(data)),
			updateMediaSource: (id: string, data: unknown) => {
				const source = mediaSourceInfoSchema.assert(data);
				return updateMediaSource(
					id,
					desktop
						? { name: source.name, description: source.description }
						: source,
				);
			},
			deleteMediaSource: async (id) => {
				await deleteMediaSource(id);
				if (!desktop) return;
				if (searchState.selectedSource === id)
					setSearchState((draft) => {
						draft.selectedSource = "";
						draft.offset = 0;
					});
				if (
					router.state.location.pathname.split("/")[2] === id &&
					router.state.location.pathname.startsWith("/sources/")
				)
					await navigate({ to: "/search", replace: true });
				queryClient.removeQueries({
					queryKey: sourceMediaQueryKeys.forSource(id),
				});
				void queryClient.invalidateQueries({ queryKey: searchQueryKeys.all() });
			},
			syncMediaSources,
		},
		queryClient,
		invalidateQueryKey: mediaSourcesQueryOptions().queryKey,
		registerEvents: subscribeAllSourceEvents,
		getSourceIds: () =>
			sourceData()
				.map((source) => source.id ?? source.name)
				.filter((id): id is string => Boolean(id)),
	});

	const addLocalFolder = async () => {
		if (!desktop) return;
		try {
			const result = await desktop.addLocalFolder();
			if (result === "cancelled") return;
			if (result === "failed") {
				toast.error(t("useSourcesPage.failedToSaveSource"));
				return;
			}
			if (result === "existing")
				toast.info(t("desktop.sourceAlreadyRegistered"));
			await queryClient.invalidateQueries({
				queryKey: mediaSourcesQueryOptions().queryKey,
			});
		} catch {
			toast.error(t("useSourcesPage.failedToSaveSource"));
		}
	};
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
					apiDocsHref={desktop ? undefined : getApiDocsUrl()}
					jobsCounts={jobsCounts}
					lockSourcePath={Boolean(desktop)}
					mediaSources={sourceData}
					onNavigate={(to) => void navigate({ to })}
					renderPendingDownloadsIndicator={
						desktop
							? undefined
							: (compact) => <PendingDownloadsIndicator compact={compact()} />
					}
					sourcePage={
						desktop
							? { ...sourcePage, handleAddSource: () => void addLocalFolder() }
							: sourcePage
					}
					statusIndicator={<RouteTransitionIndicator />}
					serverConnectionsHref={desktop ? undefined : "/servers"}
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
