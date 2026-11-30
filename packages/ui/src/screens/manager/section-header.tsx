import type { JSX } from "@solidjs/web";
import { children, Show } from "solid-js";
import { cn } from "../../utils/cn";

export const MANAGER_CARD_CLASS = "rounded-md border border-border bg-card p-4";

export function ManagerSectionHeader(props: {
	actions?: JSX.Element;
	class?: string;
	description: string;
	title: string;
	titleId?: string;
}) {
	const actions = children(() => props.actions);
	return (
		<div
			class={cn(
				"flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between",
				props.class,
			)}
		>
			<div class="min-w-0">
				<h2 class="font-semibold text-base text-foreground" id={props.titleId}>
					{props.title}
				</h2>
				<p class="mt-0.5 text-xs text-muted-foreground">{props.description}</p>
			</div>
			<Show when={actions()}>
				<div class="shrink-0">{actions()}</div>
			</Show>
		</div>
	);
}
