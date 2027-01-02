import { Show } from "solid-js";

export function EntityLabel(props: { name: string; detail?: string | null }) {
	return (
		<>
			<span class="block font-medium wrap-anywhere">{props.name}</span>
			<Show when={props.detail}>
				{(detail) => (
					<span class="block text-xs text-muted-foreground wrap-anywhere">
						{detail()}
					</span>
				)}
			</Show>
		</>
	);
}
