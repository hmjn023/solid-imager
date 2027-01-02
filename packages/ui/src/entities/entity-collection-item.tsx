import type { JSX } from "@solidjs/web";
import Ellipsis from "@lucide/solid/icons/ellipsis";
import { Button } from "../primitives/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from "../primitives/dropdown-menu";

export function EntityCollectionItem(props: {
	grid: boolean;
	name: string;
	describedBy: string;
	menuLabel: string;
	onEdit: () => void;
	children: JSX.Element;
	menu: JSX.Element;
}) {
	return (
		<article
			class={
				props.grid
					? "group/item relative min-w-0 scroll-mt-60 rounded-lg border bg-card hover:border-primary/60"
					: "relative min-w-0 scroll-mt-60 bg-card first:rounded-t-lg last:rounded-b-lg hover:bg-muted"
			}
		>
			<button
				type="button"
				class={
					props.grid
						? "flex size-full min-w-0 flex-col rounded-lg text-start focus-visible:ring-2 focus-visible:ring-ring"
						: "flex w-full min-w-0 items-center gap-3 rounded-md p-2.5 pr-12 text-start focus-visible:ring-2 focus-visible:ring-ring"
				}
				aria-label={props.name}
				aria-describedby={props.describedBy}
				onClick={props.onEdit}
			>
				{props.children}
			</button>
			<DropdownMenu placement="bottom-end">
				<div
					class={
						props.grid
							? "absolute top-1 right-1 motion-safe:transition-opacity group-hover/item:opacity-100 group-focus-within/item:opacity-100 has-[[data-open]]:opacity-100 [@media(hover:hover)]:opacity-0"
							: "absolute top-1/2 right-1 -translate-y-1/2"
					}
				>
					<DropdownMenuTrigger
						as={Button}
						size="icon"
						variant={props.grid ? "outline" : "ghost"}
						class={
							props.grid
								? "sm:pointer-fine:size-8 sm:pointer-coarse:size-11"
								: undefined
						}
						aria-label={props.menuLabel}
					>
						<Ellipsis size={18} />
					</DropdownMenuTrigger>
				</div>
				<DropdownMenuContent>{props.menu}</DropdownMenuContent>
			</DropdownMenu>
		</article>
	);
}
