import { mediaContentPath, mediaThumbnailPath } from "@solid-imager/core/http";
import { JobsBadgeContext } from "@solid-imager/ui/app-shell";
import { useJobsQueryEvents } from "@solid-imager/ui/jobs";
import {
	type DeletedMediaIdentity,
	MediaRuntimeContext,
} from "@solid-imager/ui/media-runtime";
import { RouteTransitionIndicator } from "@solid-imager/ui/router-status";
import {
	configQueryKeys,
	jobsQueryKeys,
	readQueryData,
} from "@solid-imager/ui/query";
import { fetchFromUrl } from "~/infrastructure/api-clients/fetch-url-api";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import {
	tagsQueryOptions,
	allCharactersQueryOptions,
	allIpsQueryOptions,
	allProjectsQueryOptions,
	projectsForMediaQueryOptions,
} from "~/infrastructure/api-clients/queries";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/solid-query";
import { Outlet, useNavigate, useRouter } from "@tanstack/solid-router";
import { createEffect, createSignal, onSettled, untrack } from "solid-js";
import { ApiActivityIndicator } from "~/components/api-activity-indicator";
import { ThumbnailImage } from "~/components/media/thumbnail-image";
import { useBatchJobEvents } from "~/hooks/use-batch-job-events";
import { useWorkspaceNavigation } from "~/presentation/workspace-navigation";
import { AppShell } from "./app-shell";

const JOBS_BADGE_STALE_MS = 15_000;

export function jobsBadgeQueryOptions() {
	return queryOptions({
		queryKey: [...jobsQueryKeys.all(), "badge"],
		meta: { showGlobalActivity: false },
		queryFn: ({ signal }) => orpc.jobs.badge(undefined, { signal }),
		staleTime: JOBS_BADGE_STALE_MS,
	});
}

export function AppLayout(props: { jobsReplaySince?: number }) {
	const queryClient = useQueryClient();
	const workspace = useWorkspaceNavigation();
	const navigate = useNavigate();
	const router = useRouter();
	const [context, setContext] = createSignal<WebMCP.ModelContext>();
	onSettled(() => {
		setContext(document.modelContext);
	});
	const jobsReplaySince = untrack(() => props.jobsReplaySince);
	const jobsReplay =
		jobsReplaySince === undefined
			? undefined
			: { replaySince: jobsReplaySince };
	useJobsQueryEvents((signal) => orpc.jobs.events(jobsReplay, { signal }));
	const jobsBadge = useQuery(jobsBadgeQueryOptions);
	const jobsCounts = () => readQueryData(jobsBadge) ?? { active: 0, failed: 0 };
	const publicationKey = [...configQueryKeys.all(), "webTools"] as const;
	const publication = useQuery(() => ({
		queryKey: publicationKey,
		meta: { showGlobalActivity: false },
		queryFn: ({ signal }) => orpc.config.webTools(undefined, { signal }),
		enabled: !!context(),
		refetchInterval: 30_000,
	}));
	createEffect(
		() => {
			const browser = context();
			if (!browser) return;
			const { dataUpdatedAt: _dataUpdatedAt } = publication;
			const published =
				queryClient.getQueryData<
					Awaited<ReturnType<typeof orpc.config.webTools>>
				>(publicationKey);
			return published ? { browser, published } : undefined;
		},
		(registrationContext) => {
			if (!registrationContext?.published) return;
			const { browser, published } = registrationContext;
			const registration = new AbortController();
			void import("~/infrastructure/mcp/web-tools")
				.then(({ registerWebTools }) =>
					registerWebTools(
						browser,
						published,
						queryClient,
						workspace,
						registration.signal,
					),
				)
				.catch((error: unknown) => {
					if (registration.signal.aborted) return;
					registration.abort();
					console.warn("Could not register Solid Imager WebMCP tools", error);
				});
			return () => registration.abort();
		},
	);
	const mediaRuntime = {
		contentUrl: mediaContentPath,
		thumbnailUrl: mediaThumbnailPath,
		client: orpc,
		renderThumbnail: (thumbnailProps: Parameters<typeof ThumbnailImage>[0]) => (
			<ThumbnailImage {...thumbnailProps} />
		),
		downloadMedia: (media: {
			id: string;
			mediaSourceId: string;
			modifiedAt: Date;
			fileName: string;
		}) => {
			const anchor = document.createElement("a");
			anchor.href = mediaContentPath(
				media.mediaSourceId,
				media.id,
				media.modifiedAt,
			);
			anchor.download = media.fileName;
			anchor.click();
		},
		fetchUploadBlob: fetchFromUrl,
		openJobs: (jobId?: string) => {
			if (jobId) {
				void workspace.open({ kind: "job", jobId });
				return;
			}
			void navigate({ to: "/jobs" });
		},
		onAfterDeleteMedia: async (media: DeletedMediaIdentity) => {
			const deletedLocation = router.buildLocation({
				to: "/sources/$mediaSourceId/$mediaId",
				params: { mediaSourceId: media.mediaSourceId, mediaId: media.id },
			});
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
			tagsQueryOptions,
			allCharactersQueryOptions,
			allIpsQueryOptions,
			allProjectsQueryOptions,
			projectsForMediaQueryOptions,
		},
	};
	return (
		<JobsBadgeContext value={jobsCounts}>
			<MediaRuntimeContext value={mediaRuntime}>
				<AppShell statusIndicator={<RouteTransitionIndicator />}>
					<ApiActivityIndicator />
					<Outlet />
				</AppShell>
			</MediaRuntimeContext>
		</JobsBadgeContext>
	);
}
