import type { ComponentProps } from "@solidjs/web";
import { cva, type VariantProps } from "class-variance-authority";
import { omit } from "solid-js";
import { badgeVariants } from "./badge";
import { cn } from "../utils/cn";

const statusBadgeVariants = cva("border-transparent", {
	variants: {
		tone: {
			success: "bg-success text-success-foreground",
			error: "bg-error text-error-foreground",
			info: "bg-info text-info-foreground",
			warning: "bg-warning text-warning-foreground",
			neutral: "bg-muted text-muted-foreground",
		},
	},
	defaultVariants: {
		tone: "neutral",
	},
});

export type StatusBadgeTone = NonNullable<
	VariantProps<typeof statusBadgeVariants>["tone"]
>;

export function statusBadgeToneForStatus(status: string): StatusBadgeTone {
	switch (status) {
		case "completed":
		case "ready":
		case "success":
			return "success";
		case "failed":
		case "error":
			return "error";
		case "in_progress":
		case "processing":
		case "running":
		case "syncing":
		case "info":
			return "info";
		case "pending":
		case "queued":
		case "stale":
		case "warning":
			return "warning";
		default:
			return "neutral";
	}
}

export type StatusBadgeProps = Omit<ComponentProps<"span">, "class"> & {
	class?: string;
	status?: string;
	tone?: StatusBadgeTone;
};

export function StatusBadge(props: StatusBadgeProps) {
	const others = omit(props, "class", "status", "tone");
	const tone = () =>
		props.tone ??
		(props.status ? statusBadgeToneForStatus(props.status) : "neutral");

	return (
		<span
			class={cn(
				badgeVariants({ variant: "secondary" }),
				statusBadgeVariants({ tone: tone() }),
				props.class,
			)}
			data-slot="badge"
			data-status={props.status}
			data-tone={tone()}
			{...others}
		/>
	);
}

export { statusBadgeVariants };
