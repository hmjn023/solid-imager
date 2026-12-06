import { mediaSourceInfoSchema } from "@solid-imager/core/sources";
import { subscribeAllSourceEvents } from "~/hooks/use-media-source-events";
import { useSourcesPage } from "@solid-imager/ui/sources";
import { ApiActivityIndicator } from "@solid-imager/ui/api-activity-indicator";
import { AppShell } from "@solid-imager/ui/app-shell";
import { useJobsQueryEvents } from "@solid-imager/ui/jobs";
import { MediaContentAccessContext } from "@solid-imager/ui/media-actions";
import { jobsQueryKeys, useObservedQuery } from "@solid-imager/ui/query";
import {
	RoutePendingScreen,
	RouteTransitionIndicator,
} from "@solid-imager/ui/router-status";
import { Loading } from "solid-js";
import { ShortcutPreferencesProvider } from "@solid-imager/ui/shortcuts";
import { Toaster } from "@solid-imager/ui/toast";
import { type QueryClient, useQueryClient } from "@tanstack/solid-query";
import {
	createRootRouteWithContext,
	Outlet,
	useNavigate,
} from "@tanstack/solid-router";
import { getCollections, refetchCollection } from "~/collections";
import { observeSources } from "~/collections/live-sources";
import { collectionQueryKeys } from "~/collections/query-keys";
import { PendingDownloadsIndicator } from "~/components/imports/pending-downloads-indicator";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import { getApiDocsUrl } from "~/infrastructure/settings/server-settings";
import { buildMediaContentUrl } from "~/infrastructure/media/thumbnail-runtime";
import { getApiFetch } from "~/infrastructure/tauri-fetch-helpers";
import {
	createMediaSource,
	deleteMediaSource,
	syncMediaSources,
	updateMediaSource,
} from "~/infrastructure/api-clients/sources-api";

type AppRouterContext = { queryClient: QueryClient };

const JOBS_BADGE_STALE_MS = 15_000;

export const Route = createRootRouteWithContext<AppRouterContext>()({
	component: RootRouteComponent,
});

function RootRouteComponent() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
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
					mediaSourceInfoSchema.parse(data),
				);
				await refetchCollection(sources);
				return result;
			},
			updateMediaSource: async (id: string, data: unknown) => {
				const result = await updateMediaSource(
					id,
					mediaSourceInfoSchema.parse(data),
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

	return (
		<ShortcutPreferencesProvider>
			<Toaster />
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
		</ShortcutPreferencesProvider>
	);
}
