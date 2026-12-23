import Ban from "@lucide/solid/icons/ban";
import CircleCheck from "@lucide/solid/icons/circle-check";
import Clock3 from "@lucide/solid/icons/clock-3";
import RefreshCw from "@lucide/solid/icons/refresh-cw";
import CircleAlert from "@lucide/solid/icons/triangle-exclamation-point";
import type { BatchTargets, JobDto } from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";

export const JOB_FILTERS = [
	{
		get description() {
			return t("jobsScreen.allJobs");
		},
		icon: Clock3,
		get label() {
			return t("jobsScreen.all");
		},
		value: "all",
	},
	{
		get description() {
			return t("jobsScreen.runningAndQueued");
		},
		icon: RefreshCw,
		get label() {
			return t("jobsScreen.active");
		},
		value: "active",
	},
	{
		get description() {
			return t("jobsScreen.jobsRequiringAttention");
		},
		icon: CircleAlert,
		get label() {
			return t("status.failed");
		},
		value: "failed",
	},
	{
		get description() {
			return t("jobsScreen.finishedJobs");
		},
		icon: CircleCheck,
		get label() {
			return t("status.completed");
		},
		value: "completed",
	},
	{
		get description() {
			return t("jobsScreen.cancelledJobs");
		},
		icon: Ban,
		get label() {
			return t("status.cancelled");
		},
		value: "cancelled",
	},
] as const;

export type JobFilter = (typeof JOB_FILTERS)[number];

export type LoadTargets = (
	id: string,
	offset: number,
	limit: number,
	signal: AbortSignal,
) => Promise<BatchTargets>;

export const JOB_BULK_ACTIONS = ["retry", "cancel", "delete"] as const;
export type JobBulkAction = (typeof JOB_BULK_ACTIONS)[number];

export function jobBulkActionLabel(action: JobBulkAction): string {
	switch (action) {
		case "retry":
			return t("jobsScreen.retryFailedJobs");
		case "cancel":
			return t("jobsScreen.cancelJob");
		case "delete":
			return t("jobsScreen.deleteJob");
	}
}

export function statusLabel(status: JobDto["status"]): string {
	return {
		cancelled: t("status.cancelled"),
		completed: t("status.completed"),
		failed: t("status.failed"),
		in_progress: t("status.inProgress"),
		pending: t("status.pending"),
	}[status];
}
