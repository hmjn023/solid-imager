import type { SourceSyncStatusEvent } from "@solid-imager/core/events";
import { t } from "@solid-imager/i18n";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import { Link, useLocation } from "@tanstack/solid-router";
import { createSignal, For, onSettled, Show } from "solid-js";
import { Button } from "../primitives/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "../primitives/collapsible";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../primitives/dropdown-menu";
import { TooltipContent, TooltipTrigger } from "../primitives/tooltip";
import { cn } from "../utils/cn";
import {
	ChevronDown,
	Database,
	Ellipsis,
	Plus,
	RefreshCw,
} from "../workspace/icons";
import { sourceTypeLabel } from "../shared/display-labels";
import { SidebarTooltip } from "./sidebar-tooltip";
import { sourceSyncDetail, SYNC_MINUTE_MS } from "./source-sync-timestamp";

export type SourceListProps = {
	expanded: boolean;
	mediaSources: SafeMediaSource[];
	scanProgress?: ReadonlyMap<string, SourceSyncStatusEvent["progress"]>;
	onAddSource: () => void;
	onDeleteSource: (source: SafeMediaSource) => void;
	onEditSource: (source: SafeMediaSource) => void;
	onExpandSidebar?: () => void;
	onNavigate?: () => void;
	onSyncSource: (source: SafeMediaSource) => void;
};

function SourceSyncLabel(props: {
	source: SafeMediaSource;
	progress?: SourceSyncStatusEvent["progress"];
	nowMs: number | null;
}) {
	const syncDetail = () => sourceSyncDetail(props.source, props.nowMs);
	return (
		<span
			class="mt-0.5 block truncate text-label-xs text-muted-foreground tabular-nums"
			title={syncDetail().title}
		>
			<Show
				when={props.progress}
				fallback={
					<>
						{syncDetail().text}
						<Show when={props.source.syncStatus === "syncing"}>
							<progress
								class="block h-1 w-full accent-primary"
								aria-label={t("sourceList.syncing")}
							/>
						</Show>
					</>
				}
			>
				{(progress) => (
					<>
						{t("sourceList.progress", {
							processed: progress().processed,
							total: progress().total,
						})}
						<progress
							class="block h-1 w-full accent-primary"
							aria-label={t("sourceList.syncing")}
							value={progress().processed}
							max={progress().total}
						/>
					</>
				)}
			</Show>
		</span>
	);
}

function SourceActions(props: {
	onDelete: () => void;
	onEdit: () => void;
	onSync: () => void;
	isSyncing: boolean;
	sourceName: string;
}) {
	return (
		<DropdownMenu placement="right-start">
			<DropdownMenuTrigger
				data-source-syncing={String(props.isSyncing)}
				aria-label={t("sourceList.actionsForValue", {
					value0: String(props.sourceName),
				})}
				class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring md:size-7"
			>
				<Ellipsis aria-hidden="true" size={14} />
			</DropdownMenuTrigger>
			<DropdownMenuContent class="w-44 space-y-1 p-1.5">
				<DropdownMenuItem
					class="min-h-11 md:min-h-8"
					disabled={props.isSyncing}
					onSelect={props.onSync}
				>
					<RefreshCw aria-hidden="true" size={14} />
					{props.isSyncing ? t("status.syncing") : t("sourceList.sync")}
				</DropdownMenuItem>
				<DropdownMenuItem
					disabled={props.isSyncing}
					class="min-h-11 md:min-h-8"
					onSelect={props.onEdit}
				>
					{t("actions.edit")}
				</DropdownMenuItem>
				<DropdownMenuItem
					class="min-h-11 text-destructive focus:bg-destructive/10 focus:text-destructive md:min-h-8"
					disabled={props.isSyncing}
					onSelect={props.onDelete}
				>
					{t("actions.delete")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function SourceList(props: SourceListProps) {
	const [sourcesOpen, setSourcesOpen] = createSignal(true);
	const [nowMs, setNowMs] = createSignal<number | null>(null);
	onSettled(() => {
		setNowMs(Date.now());
		const timer = window.setInterval(
			() => setNowMs(Date.now()),
			SYNC_MINUTE_MS,
		);
		return () => window.clearInterval(timer);
	});
	const currentSourceId = useLocation({
		select: ({ pathname }) => {
			const match = /^\/sources\/([^/]+)/.exec(pathname);
			return match?.[1] ? decodeURIComponent(match[1]) : undefined;
		},
	});
	const isCurrentSource = (id: string | undefined) => currentSourceId() === id;
	const handleSourcesOpenChange = (open: boolean) => {
		if (props.expanded) {
			setSourcesOpen(open);
		} else {
			setSourcesOpen(true);
			props.onExpandSidebar?.();
		}
	};

	return (
		<Collapsible
			class="mt-1 min-h-0"
			onOpenChange={handleSourcesOpenChange}
			open={props.expanded && sourcesOpen()}
		>
			<SidebarTooltip disabled={props.expanded}>
				<TooltipTrigger
					aria-label={t("sourceList.sources")}
					as={CollapsibleTrigger}
					class={cn(
						"flex h-11 w-full items-center rounded-md font-medium text-muted-foreground text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:h-10",
						props.expanded ? "gap-2 px-3 text-left" : "justify-center px-0",
					)}
				>
					<Database aria-hidden="true" class="shrink-0" size={18} />
					<span
						class="workspace-nav-label min-w-0 flex-1 truncate"
						aria-hidden={props.expanded ? undefined : "true"}
					>
						{t("sourceList.sources")}
					</span>
					<ChevronDown
						aria-hidden="true"
						class={cn(
							"shrink-0 transition-transform motion-reduce:transition-none",
							{ hidden: !props.expanded, "rotate-180": sourcesOpen() },
						)}

						size={14}
					/>
				</TooltipTrigger>
				<TooltipContent>{t("sourceList.sources")}</TooltipContent>
			</SidebarTooltip>
			<CollapsibleContent>
				<div class="ml-4 border-border border-l py-1 pl-2">
					<Show
						fallback={
							<p class="px-2 py-3 text-muted-foreground text-xs">
								{t("sourceList.noSourcesYet")}
							</p>
						}
						when={props.mediaSources.length > 0}
					>
						<For
							each={props.mediaSources}
							keyed={(source) => source.id ?? source}
						>
							{(source) => (
								<div
									class={`group/source flex min-h-11 items-center rounded-md pr-1 ${
										isCurrentSource(source().id)
											? "bg-accent"
											: "hover:bg-muted"
									}`}
								>
									<Link
										preload="intent"
										aria-current={
											isCurrentSource(source().id) ? "page" : undefined
										}
										class="min-w-0 flex-1 rounded-md px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
										onClick={props.onNavigate}
										params={{ mediaSourceId: source().id ?? "" }}
										to="/sources/$mediaSourceId"
									>
										<span
											class={cn(
												"block truncate font-medium text-xs",
												isCurrentSource(source().id)
													? "text-primary"
													: "text-foreground",
											)}
											title={source().name}
										>
											{source().name}
										</span>
										<span class="mt-0.5 block truncate text-label-xs text-muted-foreground">
											{t("sourceList.valueValueValueItems", {
												value0: String(sourceTypeLabel(source().type)),
												value2: String(
													source().mediaCount?.toLocaleString() ?? "—",
												),
											})}
										</span>
										<SourceSyncLabel
											progress={props.scanProgress?.get(source().id ?? "")}
											nowMs={nowMs()}
											source={source()}
										/>
									</Link>
									<SourceActions
										onDelete={() => props.onDeleteSource(source())}
										onEdit={() => props.onEditSource(source())}
										onSync={() => props.onSyncSource(source())}
										isSyncing={
											source().syncStatus === "syncing" ||
											!!props.scanProgress?.has(source().id ?? "")
										}
										sourceName={source().name}
									/>
								</div>
							)}
						</For>
					</Show>
				</div>
				<Button
					class="mt-1 h-11 w-full justify-start px-6 text-xs md:h-8"
					onClick={props.onAddSource}
					size="sm"
					variant="ghost"
				>
					<Plus aria-hidden="true" size={14} />
					{t("actions.addSource")}
				</Button>
			</CollapsibleContent>
		</Collapsible>
	);
}
