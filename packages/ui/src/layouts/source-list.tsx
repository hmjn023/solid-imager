import { getLocale, t } from "@solid-imager/i18n";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import { Link, useLocation } from "@tanstack/solid-router";
import { createSignal, For, onCleanup, Show } from "solid-js";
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

export type SourceListProps = {
	expanded: boolean;
	mediaSources: SafeMediaSource[];
	onAddSource: () => void;
	onDeleteSource: (source: SafeMediaSource) => void;
	onEditSource: (source: SafeMediaSource) => void;
	onExpandSidebar?: () => void;
	onNavigate?: () => void;
	onSyncSource: (source: SafeMediaSource) => void;
};

const syncDateFormatOptions = {
	dateStyle: "short",
	timeStyle: "short",
} as const;
const syncDateFormatters = {
	ja: new Intl.DateTimeFormat("ja", syncDateFormatOptions),
	en: new Intl.DateTimeFormat("en", syncDateFormatOptions),
};
const syncTimeFormatters = {
	ja: new Intl.DateTimeFormat("ja", { timeStyle: "short" }),
	en: new Intl.DateTimeFormat("en", { timeStyle: "short" }),
};
const syncMonthDayTimeFormatters = {
	ja: new Intl.DateTimeFormat("ja", {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}),
	en: new Intl.DateTimeFormat("en", {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}),
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function isSameLocalCalendarDay(a: Date, b: Date): boolean {
	return (
		a.getFullYear() === b.getFullYear() &&
		a.getMonth() === b.getMonth() &&
		a.getDate() === b.getDate()
	);
}

function formatCompactSyncTimestamp(
	value: Date | string,
	nowMs: number,
): string {
	const date = value instanceof Date ? value : new Date(value);
	const locale = getLocale();
	if (Number.isNaN(date.getTime())) {
		return syncDateFormatters[locale].format(date);
	}
	const diffMs = nowMs - date.getTime();
	if (diffMs >= 0 && diffMs < MINUTE_MS) {
		return t("sourceList.justNow");
	}
	if (diffMs >= MINUTE_MS && diffMs < HOUR_MS) {
		return t("sourceList.minutesAgo", {
			value0: String(Math.floor(diffMs / MINUTE_MS)),
		});
	}
	const now = new Date(nowMs);
	if (isSameLocalCalendarDay(date, now)) {
		return t("sourceList.todayAt", {
			value0: syncTimeFormatters[locale].format(date),
		});
	}
	const yesterday = new Date(nowMs);
	yesterday.setDate(yesterday.getDate() - 1);
	if (isSameLocalCalendarDay(date, yesterday)) {
		return t("sourceList.yesterdayAt", {
			value0: syncTimeFormatters[locale].format(date),
		});
	}
	if (date.getFullYear() === now.getFullYear()) {
		return syncMonthDayTimeFormatters[locale].format(date);
	}
	return syncDateFormatters[locale].format(date);
}

function sourceSyncDetail(
	source: SafeMediaSource,
	nowMs: number,
): { text: string; title?: string } {
	if (source.syncStatus === "syncing") {
		return { text: t("sourceList.syncing") };
	}
	if (source.syncStatus === "error") {
		return {
			text: source.lastSyncError
				? t("useManagerPage.errorValue", {
						value0: String(source.lastSyncError),
					})
				: t("sourceList.syncError"),
			title: source.lastSyncError ?? t("sourceList.syncError"),
		};
	}
	if (source.lastSyncCompletedAt) {
		const locale = getLocale();
		const fullDate = syncDateFormatters[locale].format(
			source.lastSyncCompletedAt,
		);
		return {
			text: t("sourceList.lastSyncValue", {
				value0: formatCompactSyncTimestamp(source.lastSyncCompletedAt, nowMs),
			}),
			title: t("sourceList.lastSyncValue", { value0: fullDate }),
		};
	}
	return { text: t("sourceList.notSynced") };
}

function SourceSyncLabel(props: { source: SafeMediaSource; nowMs: number }) {
	const syncDetail = () => sourceSyncDetail(props.source, props.nowMs);
	return (
		<span
			class="mt-0.5 block truncate text-label-xs text-muted-foreground tabular-nums"
			title={syncDetail().title}
		>
			{syncDetail().text}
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
				<DropdownMenuItem class="min-h-11 md:min-h-8" onSelect={props.onEdit}>
					{t("actions.edit")}
				</DropdownMenuItem>
				<DropdownMenuItem
					class="min-h-11 text-destructive focus:bg-destructive/10 focus:text-destructive md:min-h-8"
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
	const [nowMs, setNowMs] = createSignal(Date.now());
	if (typeof window !== "undefined") {
		const timer = window.setInterval(() => setNowMs(Date.now()), MINUTE_MS);
		onCleanup(() => window.clearInterval(timer));
	}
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
						class={cn("min-w-0 flex-1 truncate", { hidden: !props.expanded })}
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
				<div class="ml-4 max-h-menu-source overflow-y-auto overscroll-contain border-border border-l py-1 pl-2 scrollbar-stable">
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
										<SourceSyncLabel nowMs={nowMs()} source={source()} />
									</Link>
									<SourceActions
										onDelete={() => props.onDeleteSource(source())}
										onEdit={() => props.onEditSource(source())}
										onSync={() => props.onSyncSource(source())}
										isSyncing={source().syncStatus === "syncing"}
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
