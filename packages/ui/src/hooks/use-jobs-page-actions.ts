import type { BatchTargets, JobDto } from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";
import type { QueryClient } from "@tanstack/solid-query";
import { jobsQueryKeys } from "../query-options/jobs-query";
import { toast } from "../primitives/toast";
import { triggerBlobDownload } from "../utils/browser-download";
import type { JobBulkAction } from "../screens/jobs/jobs-filters";

const BULK_CONCURRENCY = 8;

export type JobsPageActionsClient = {
	jobs: {
		targets: (
			input: { id: string; offset: number; limit: number },
			options?: { signal?: AbortSignal },
		) => Promise<BatchTargets>;
		retry: (input: {
			id: string;
			replacementUploadId?: string;
		}) => Promise<unknown>;
		delete: (input: { id: string }) => Promise<unknown>;
		cancel: (input: { id: string }) => Promise<unknown>;
	};
	media: {
		upload: (input: {
			sourceId: string;
			reservationId: string;
			filename: string;
			file: File;
		}) => Promise<unknown>;
	};
};

export type UseJobsPageActionsOptions = {
	client: JobsPageActionsClient;
	queryClient: QueryClient;
	downloadArtifact: (jobId: string) => Promise<Blob>;
	onRefresh: () => Promise<void>;
};

export function useJobsPageActions(options: UseJobsPageActionsOptions) {
	const invalidateJobs = () =>
		options.queryClient.invalidateQueries({
			queryKey: jobsQueryKeys.all(),
		});

	return {
		onUploadTarget: (
			sourceId: string,
			reservationId: string,
			filename: string,
			file: File,
		) =>
			options.client.media.upload({ sourceId, reservationId, filename, file }),

		loadTargets: (
			id: string,
			offset: number,
			limit: number,
			signal?: AbortSignal,
		) => options.client.jobs.targets({ id, offset, limit }, { signal }),

		onRefresh: options.onRefresh,

		onRetry: async (jobId: string, replacementUploadId?: string) => {
			try {
				await options.client.jobs.retry({ id: jobId, replacementUploadId });
				await invalidateJobs();
				toast.success(t("jobs.jobQueuedForRetry"));
			} catch (error) {
				toast.error(t("jobs.failedToRetryJob"), {
					description: error instanceof Error ? error.message : undefined,
				});
				throw error;
			}
		},

		onBulkAction: async (action: JobBulkAction, jobIds: string[]) => {
			let failedCount = 0;
			let firstError: unknown;
			for (let index = 0; index < jobIds.length; index += BULK_CONCURRENCY) {
				const results = await Promise.allSettled(
					jobIds
						.slice(index, index + BULK_CONCURRENCY)
						.map((jobId) => options.client.jobs[action]({ id: jobId })),
				);
				for (const result of results) {
					if (result.status === "rejected") {
						failedCount += 1;
						if (firstError === undefined) {
							firstError = result.reason;
						}
					}
				}
			}
			await invalidateJobs();
			if (failedCount > 0) {
				const message = t(
					action === "retry"
						? "jobs.valueOfValueJobsFailedToQueueForRetry"
						: "jobs.bulkActionFailed",
					{
						value0: String(failedCount),
						value1: String(jobIds.length),
					},
				);
				toast.error(message, {
					description:
						firstError instanceof Error ? firstError.message : undefined,
				});
				throw firstError instanceof Error ? firstError : new Error(message);
			}
			toast.success(
				t(
					action === "retry"
						? "jobs.valueJobsQueuedForRetry"
						: action === "cancel"
							? "jobs.cancellationsRequested"
							: "jobs.jobsDeleted",
					{ value0: String(jobIds.length) },
				),
			);
		},

		onCancel: async (jobId: string) => {
			try {
				await options.client.jobs.cancel({ id: jobId });
				await invalidateJobs();
				toast.success(t("jobs.jobCancellationRequested"));
			} catch (error) {
				toast.error(t("jobs.failedToCancelJob"), {
					description: error instanceof Error ? error.message : undefined,
				});
				throw error;
			}
		},

		onDownload: (job: JobDto) => {
			const artifact = job.artifact;
			if (!artifact) return;
			return (async () => {
				try {
					const blob = await options.downloadArtifact(job.id);
					triggerBlobDownload(blob, artifact.fileName);
					toast.success(
						t("manager.downloadedValue", {
							value0: String(artifact.fileName),
						}),
					);
				} catch (error) {
					toast.error(t("jobs.failedToDownloadArtifact"), {
						description: error instanceof Error ? error.message : undefined,
					});
					throw error;
				}
			})();
		},
	};
}
