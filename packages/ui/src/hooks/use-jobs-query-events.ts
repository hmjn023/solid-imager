import { handleRegionJobEvent } from "../media/region-job-events";
import { useQueryClient } from "@tanstack/solid-query";
import { onCleanup } from "solid-js";
import {
	jobsQueryKeys,
	updateCachedJobProgress,
} from "../query-options/jobs-query";
import { useJobEvents, type JobEventStreamFactory } from "./use-job-events";

// The stream replays terminal events on connection. Finish the current read, then
// fetch the latest state once for all events received while that read was pending.
/** Applies progress events to cached jobs and coalesces other events into query refreshes. */
export function useJobsQueryEvents(openStream: JobEventStreamFactory) {
	const client = useQueryClient();
	let disposed = false;
	// An undefined ID refreshes all jobs. Progress only refreshes that batch's pages.
	const refreshing = new Map<string | undefined, { dirty: boolean }>();
	onCleanup(() => {
		disposed = true;
	});
	async function refresh(targetId?: string) {
		const current = refreshing.get(targetId);
		if (current) {
			current.dirty = true;
			return;
		}
		const state = { dirty: true };
		refreshing.set(targetId, state);
		const key = {
			queryKey:
				targetId === undefined
					? jobsQueryKeys.all()
					: jobsQueryKeys.targets(targetId),
		};
		try {
			// Join an existing read first. Invalidating it directly can reuse its stale response.
			if (client.isFetching(key)) {
				await client.refetchQueries(
					{ ...key, type: "active", fetchStatus: "fetching" },
					{ cancelRefetch: false },
				);
			}
			while (state.dirty && !disposed) {
				state.dirty = false;
				await client.invalidateQueries(key, { cancelRefetch: false });
			}
		} finally {
			refreshing.delete(targetId);
		}
	}
	async function refreshDetail(jobId: string) {
		const detail = { queryKey: jobsQueryKeys.detail(jobId) };
		// Initial reads cannot be cancelled by invalidateQueries. Let them finish first.
		await client.refetchQueries(
			{ ...detail, type: "active", fetchStatus: "fetching" },
			{ cancelRefetch: false },
		);
		if (!disposed)
			await client.invalidateQueries(detail, { cancelRefetch: true });
	}
	useJobEvents(
		openStream,
		(event) => {
			handleRegionJobEvent(event);
			if ("importBatchId" in event.data && event.data.importBatchId) {
				// Child jobs are hidden from the list. The parent publishes its own progress.
				if (event.data.jobId) void refreshDetail(event.data.jobId);
			} else if (event.event === "job-progress" && !event.data.created) {
				updateCachedJobProgress(client, event.data);
				if (event.data.jobId) void refresh(event.data.jobId);
			} else void refresh();
		},
		() => {
			// Replay is bounded by both age and count. Reconcile even after a silent reconnect.
			void refresh();
		},
	);
}
