import { downloadCompletedJobArtifact } from "@solid-imager/client";
import {
	createManagerPageActions,
	createManagerScreenBindings,
	useManagerPage,
} from "@solid-imager/ui/manager";
import { ManagerScreen } from "@solid-imager/ui/screens/manager";
import { useQueryClient } from "@tanstack/solid-query";
import { Show } from "solid-js";
import { RegionReview } from "@solid-imager/ui/screens/region-review";
import { useWorkspaceNavigation } from "~/presentation/workspace-navigation";
import { ClientOnly, useLoaderData, useNavigate } from "@tanstack/solid-router";
import type { JSX } from "@solidjs/web";
import { useBatchJobEvents } from "~/hooks/use-batch-job-events";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import {
	allCharactersQueryOptions,
	allIpsQueryOptions,
	allProjectsQueryOptions,
	mediaSourcesQueryOptions,
} from "~/infrastructure/api-clients/queries";

const managerQueryOptions = {
	projects: allProjectsQueryOptions,
	ips: allIpsQueryOptions,
	characters: allCharactersQueryOptions,
	sources: mediaSourcesQueryOptions,
};

const managerActions = createManagerPageActions(orpc);

export function ManagerPage(): JSX.Element {
	const workspace = useWorkspaceNavigation();
	return (
		<Show
			when={workspace.regionReview()}
			fallback={
				<ManagerTools openReview={() => workspace.setRegionReview(true)} />
			}
		>
			<ClientOnly>
				<RegionReview
					api={orpc.ai}
					details={(input) => orpc.media.getDetails(input)}
					close={() => workspace.setRegionReview(false)}
				/>
			</ClientOnly>
		</Show>
	);
}
function ManagerTools(props: { openReview: () => void }): JSX.Element {
	const navigate = useNavigate({ from: "/manager" });
	const initialActiveBatches = useLoaderData({ from: "/manager" });
	const queryClient = useQueryClient();
	const openJobs = (jobId?: string) => {
		void navigate({ to: "/jobs", search: jobId ? { jobId } : {} });
	};
	const manager = useManagerPage({
		queryClient,
		queryOptions: managerQueryOptions,
		initialActiveBatches,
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
	});

	return (
		<ManagerScreen
			openReview={props.openReview}
			manager={manager}
			{...bindings}
		/>
	);
}
