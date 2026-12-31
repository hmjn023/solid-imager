import { GenerationPresets } from "../media/generation-presets";
import { downloadCompletedJobArtifact } from "@solid-imager/client";
import {
	createManagerPageActions,
	createManagerScreenBindings,
	useManagerPage,
} from "@solid-imager/ui/manager";
import { ManagerScreen } from "@solid-imager/ui/screens/manager";
import { useQueryClient } from "@tanstack/solid-query";
import { useLoaderData, useNavigate, useSearch } from "@tanstack/solid-router";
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
	const search = useSearch({ from: "/manager" });
	const image = () => {
		const { presetMediaId: mediaId, presetSourceId: sourceId } = search();
		return mediaId && sourceId ? { sourceId, mediaId } : undefined;
	};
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
			openPresets={!!image()}
			renderPresets={() => <GenerationPresets image={image()} />}
			manager={manager}
			{...bindings}
		/>
	);
}
