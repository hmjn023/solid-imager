import { downloadCompletedJobArtifact } from "@solid-imager/client";
import {
	createManagerPageActions,
	createManagerScreenBindings,
	prefetchManagerPageQueries,
	useManagerPage,
} from "@solid-imager/ui/manager";
import { ManagerScreen } from "@solid-imager/ui/screens/manager";
import { useQueryClient } from "@tanstack/solid-query";
import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useBatchJobEvents } from "~/hooks/use-batch-job-events";
import { fetchAsBlobUrl } from "~/infrastructure/tauri-fetch-helpers";
import { orpc } from "~/orpc-client";
import {
	allCharactersQueryOptions,
	allIpsQueryOptions,
	allProjectsQueryOptions,
	mediaSourcesQueryOptions,
} from "~/queries";

const managerQueryOptions = {
	projects: allProjectsQueryOptions,
	ips: allIpsQueryOptions,
	characters: allCharactersQueryOptions,
	sources: mediaSourcesQueryOptions,
};

const managerActions = createManagerPageActions(orpc);

export const Route = createFileRoute("/manager")({
	loader: ({ context }) => {
		prefetchManagerPageQueries(context.queryClient, managerQueryOptions);
	},
	component: ManagerPage,
});

function ManagerPage() {
	const navigate = useNavigate({ from: "/manager" });
	const queryClient = useQueryClient();
	const openJobs = (jobId?: string) => {
		void navigate({ to: "/jobs", search: jobId ? { jobId } : {} });
	};

	const manager = useManagerPage({
		queryClient,
		queryOptions: managerQueryOptions,
		actions: managerActions,
		useBatchJobEvents,
		onOpenJobs: openJobs,
	});
	const bindings = createManagerScreenBindings({
		client: orpc,
		queryClient,
		openJobs,
		openMedia: (mediaSourceId, mediaId) => {
			void navigate({
				to: "/sources/$mediaSourceId/$mediaId",
				params: { mediaSourceId, mediaId },
			});
		},
		downloadArtifact: (jobId) => downloadCompletedJobArtifact(orpc.jobs, jobId),
		resolveThumbnailUrl: fetchAsBlobUrl,
		releaseThumbnailUrl: (url) => URL.revokeObjectURL(url),
		openAccountVerificationProfile: isTauri()
			? (url) => invoke<void>("open_x_verification_profile", { url })
			: undefined,
	});

	return <ManagerScreen manager={manager} {...bindings} />;
}
