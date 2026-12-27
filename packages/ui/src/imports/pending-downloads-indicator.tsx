import { t } from "@solid-imager/i18n";
import { Show } from "solid-js";
import { ImportReviewModal } from "./import-review-modal";
import type { PendingDownloadsIndicatorProps as PendingDownloadsIndicatorBaseProps } from "./pending-downloads-indicator.types";
import { PendingDownloadsIndicatorCore } from "./pending-downloads-indicator-core";
import { SidebarMenuButton } from "../primitives/sidebar";
import { cn } from "../utils/cn";
import { Inbox } from "../workspace/icons";

export type PendingDownloadsIndicatorProps =
	PendingDownloadsIndicatorBaseProps & {
		compact?: boolean;
	};

export type {
	ImportEventConnectedHandler,
	ImportEventHandler,
} from "./pending-downloads-indicator.types";

function formatBadgeCount(count: number): string {
	return count > 99 ? "99+" : String(count);
}

export function PendingDownloadsIndicator(
	props: PendingDownloadsIndicatorProps,
) {
	return (
		<PendingDownloadsIndicatorCore
			{...props}
			renderButton={({ onOpen, pendingCount }) => {
				const count = () => pendingCount() ?? 0;
				const hasPendingImports = () => count() > 0;
				const accessibleLabel = () =>
					t("pendingDownloadsIndicator.importInboxValue", {
						value0: String(
							hasPendingImports()
								? t("pendingDownloadsIndicator.valueItems", {
										value0: String(count()),
									})
								: "",
						),
					});
				return (
					<SidebarMenuButton
						aria-disabled={hasPendingImports() ? "false" : "true"}
						aria-label={accessibleLabel()}
						data-import-count={count()}
						class={cn(
							"relative h-11 font-medium text-muted-foreground text-sm aria-disabled:cursor-default aria-disabled:opacity-75 md:h-10",
							props.compact
								? "size-11 justify-center px-0 md:h-10 md:w-full"
								: "px-3",
						)}
						onClick={() => {
							if (hasPendingImports()) onOpen();
						}}
						tooltip={accessibleLabel()}
						tooltipDisabled={!props.compact}
						type="button"
					>
						<Inbox aria-hidden="true" class="shrink-0" size={18} />
						<span
							class={cn("min-w-0 flex-1 truncate", {
								hidden: props.compact,
							})}
						>
							{t("navigation.importInbox")}
						</span>
						<Show when={hasPendingImports()}>
							<span
								aria-hidden="true"
								class={cn(
									"rounded-full bg-accent font-medium text-primary tabular-nums",
									props.compact
										? "absolute top-0.5 right-0.5 px-1 py-0.5 text-micro leading-none"
										: "ml-auto shrink-0 px-1.5 py-0.5 text-label-xs",
								)}
							>
								{formatBadgeCount(count())}
							</span>
						</Show>
					</SidebarMenuButton>
				);
			}}
			renderFallback={() => (
				<SidebarMenuButton
					aria-disabled="true"
					aria-label={t("navigation.importInbox")}
					class={cn(
						"relative h-11 cursor-default font-medium text-muted-foreground text-sm opacity-75 md:h-10",
						props.compact
							? "size-11 justify-center px-0 md:h-10 md:w-full"
							: "px-3",
					)}
					tooltip={t("navigation.importInbox")}
					tooltipDisabled={!props.compact}
					type="button"
				>
					<Inbox aria-hidden="true" class="shrink-0" size={18} />
					<span
						class={cn("min-w-0 flex-1 truncate", {
							hidden: props.compact,
						})}
					>
						{t("navigation.importInbox")}
					</span>
				</SidebarMenuButton>
			)}
			renderModal={(modalProps) => (
				<ImportReviewModal
					{...modalProps}
					cancelPending={props.cancelPending}
					danbooruPreview={props.danbooruPreview}
					listPending={props.listPending}
					listSources={props.listSources}
					pixivPreview={props.pixivPreview}
					processPending={props.processPending}
				/>
			)}
		/>
	);
}
