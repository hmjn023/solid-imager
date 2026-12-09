import type { ParentProps } from "solid-js";
import { createSignal } from "solid-js";
import { Tooltip } from "../primitives/tooltip";

export function SidebarTooltip(props: ParentProps<{ disabled: boolean }>) {
	const [open, setOpen] = createSignal(false);
	createEffect(
		() => props.disabled,
		(disabled) => {
			if (disabled) setOpen(false);
		},
	);

	return (
		<Tooltip
			disabled={props.disabled}
			onOpenChange={(next) => setOpen(next && !props.disabled)}
			open={open() && !props.disabled}
			placement="right"
		>
			{props.children}
		</Tooltip>
	);
}

import { createEffect } from "solid-js";
