// Adapted from the Solid UI v2 input-group registry recipe.
import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "../utils/cn";

export function InputGroup(props: ComponentProps<"fieldset">) {
	return (
		<fieldset
			data-slot="input-group"
			{...omit(props, "class")}
			class={cn(
				"group/input-group flex min-w-0 items-center outline-none",
				props.class,
			)}
		/>
	);
}

export function InputGroupAddon(
	props: ComponentProps<"label"> & {
		for: string;
		align?: "inline-start" | "inline-end";
	},
) {
	const align = () => props.align ?? "inline-start";
	return (
		// oxlint-disable-next-line jsx-a11y/label-has-associated-control -- Solid uses the native for attribute, which points to the input ID.
		<label
			for={props.for}
			data-slot="input-group-addon"
			data-align={align()}
			{...omit(props, "align", "class", "for")}
			class={cn(
				"flex shrink-0 cursor-text select-none items-center justify-center",
				align() === "inline-start" ? "order-first" : "order-last",
				props.class,
			)}
		/>
	);
}
