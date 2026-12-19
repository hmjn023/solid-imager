import { downloadCompletedJobArtifact } from "@solid-imager/client";
import {
	jobSelectionSearchSchema,
	useJobInspection,
	useJobsList,
	useJobsPageActions,
	useJobsQueryEvents,
} from "@solid-imager/ui/jobs";
import { JobsScreen } from "@solid-imager/ui/screens/jobs";
import { useQueryClient } from "@tanstack/solid-query";
import { createFileRoute } from "@tanstack/solid-router";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import { buildThumbnailUrl } from "~/infrastructure/media/thumbnail-runtime";

export const Route = createFileRoute("/jobs")({
	validateSearch: jobSelectionSearchSchema,
	component: JobsRoute,
});

function JobsRoute() {
	const jobsList = useJobsList(orpc.jobs);
	const jobsQuery = jobsList.query;
	const search = Route.useSearch();
	const navigate = Route.useNavigate();
	const inspection = useJobInspection(
		() => search().jobId,
		jobsList.list,
		(id, signal) => orpc.jobs.get({ id }, { signal }),
		(jobId) => void navigate({ search: { jobId } }),
		() => void navigate({ search: { jobId: undefined } }),
	);
	const queryClient = useQueryClient();

	useJobsQueryEvents((signal) => orpc.jobs.events(undefined, { signal }));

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
		/>
	);
}
