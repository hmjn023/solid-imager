import X from "@lucide/solid/icons/x";
import { Show } from "solid-js";
import { cn } from "../utils/cn";

export type SearchTokenChipProps = {
	class?: string;
	destructive?: boolean;
	label: string;
	onRemove?: () => void;
	removable?: boolean;
	removeLabel?: string;
};

export function SearchTokenChip(props: SearchTokenChipProps) {
	const removable = () => props.removable !== false && props.onRemove;
	return (
		<span
			class={cn(
				"inline-flex min-h-11 max-w-52 items-center gap-1 px-1.5 font-medium text-label-sm sm:h-6 sm:min-h-6",
				removable() ? "rounded-full" : "rounded",
				props.destructive
					? "bg-error text-error-foreground"
					: "bg-accent text-primary",
				props.class,
			)}
			data-slot="search-token-chip"
		>
			<span class="truncate">{props.label}</span>
			<Show when={removable()}>
				<button
					aria-label={props.removeLabel}
					class="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-foreground/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-4"
					onClick={() => props.onRemove?.()}
					type="button"
				>
					<X aria-hidden="true" size={12} />
				</button>
			</Show>
		</span>
	);
}
