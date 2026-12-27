import { t } from "@solid-imager/i18n";
import Ellipsis from "@lucide/solid/icons/ellipsis";
import Globe from "@lucide/solid/icons/globe";
import type { JSX } from "@solidjs/web";
import { Button } from "../primitives/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../primitives/dropdown-menu";

export function ViewerActionsMenu(props: {
	siteUrl: string;
	children?: JSX.Element;
	triggerRef?: (element: HTMLButtonElement) => void;
	onCloseAutoFocus?: (event: Event) => void;
}) {
	return (
		<DropdownMenu placement="bottom-end">
			<DropdownMenuTrigger
				data-viewer-menu={props.siteUrl}
				ref={(element: HTMLButtonElement) => props.triggerRef?.(element)}
				as={Button}
				variant="outline"
				size="icon"
				class="size-11 shrink-0 bg-card sm:size-9"
				aria-label={t("mediaActions.moreActions")}
				title={t("mediaActions.moreActions")}
			>
				<Ellipsis aria-hidden="true" />
			</DropdownMenuTrigger>
			<DropdownMenuContent
				class="workspace-theme min-w-48"
				onCloseAutoFocus={props.onCloseAutoFocus}
			>
				{props.children}
				<DropdownMenuItem
					as="a"
					class="min-h-11 sm:min-h-9"
					href={props.siteUrl}
					target="_blank"
					rel="noopener noreferrer"
				>
					<Globe aria-hidden="true" size={16} />
					{t("workspace.openSite")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
