import { downloadCompletedJobArtifact } from "@solid-imager/client";
import {
	useJobInspection,
	useJobsList,
	useJobsPageActions,
} from "@solid-imager/ui/jobs";
import { JobsScreen } from "@solid-imager/ui/screens/jobs";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import { createMemo } from "solid-js";
import { buildThumbnailUrl } from "~/components/media/thumbnail-image";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import { mediaSourcesQueryOptions } from "~/infrastructure/api-clients/queries";
import { useWorkspaceNavigation } from "~/presentation/workspace-navigation";
import { useWorkspaceView } from "~/presentation/workspace-view";

export function JobsPage() {
	const jobsList = useJobsList(orpc.jobs);
	const jobsQuery = jobsList.query;
	const workspace = useWorkspaceNavigation();
	const inspection = useJobInspection(
		workspace.selectedJobId,
		jobsList.list,
		(id, signal) => orpc.jobs.get({ id }, { signal }),
		(jobId) => void workspace.open({ kind: "job", jobId }),
		workspace.clearSelectedJob,
	);
	useWorkspaceView(() => ({
		kind: "jobs",
		job: inspection.job(),
		failed: inspection.failed(),
	}));
	const queryClient = useQueryClient();
	const mediaSources = useQuery(mediaSourcesQueryOptions);
	const sourceNames = createMemo(() => {
		const map = new Map<string, string>();
		for (const source of mediaSources.data ?? []) {
			if (source.id) map.set(source.id, source.name);
		}
		return map;
	});
	const actions = useJobsPageActions({
		client: orpc,
		queryClient,
		downloadArtifact: (jobId) => downloadCompletedJobArtifact(orpc.jobs, jobId),
		onRefresh: async () => {
			await jobsQuery.refetch();
		},
	});

	return (
		<JobsScreen
			processingClient={orpc.jobs}
			{...jobsList.screen}
			{...actions}
			inspection={inspection}
			buildThumbnailUrl={buildThumbnailUrl}
			sourceNames={sourceNames()}
		/>
	);
}
