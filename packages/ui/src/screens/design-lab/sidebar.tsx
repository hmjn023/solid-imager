import ArrowDownUp from "@lucide/solid/icons/arrow-down-up";
import BriefcaseBusiness from "@lucide/solid/icons/briefcase-business";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import Clock3 from "@lucide/solid/icons/clock-3";
import Database from "@lucide/solid/icons/database";
import Grid3X3 from "@lucide/solid/icons/grid-3x3";
import Image from "@lucide/solid/icons/image";
import Inbox from "@lucide/solid/icons/inbox";
import Library from "@lucide/solid/icons/library";
import PanelLeftClose from "@lucide/solid/icons/panel-left-close";
import PanelLeftOpen from "@lucide/solid/icons/panel-left-open";
import PanelsTopLeft from "@lucide/solid/icons/panels-top-left";
import Plus from "@lucide/solid/icons/plus";
import RefreshCw from "@lucide/solid/icons/refresh-cw";
import Search from "@lucide/solid/icons/search";
import Settings from "@lucide/solid/icons/settings";
import type { JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { Button } from "../../primitives/button";
import {
	CollapsibleContent,
	CollapsibleRoot,
	CollapsibleTrigger,
} from "../../primitives/collapsible";
import type { DesignLabView } from "./mock-data";
import { MOCK_SOURCES } from "./mock-data";

export function SidebarItem(props: {
	active?: boolean;
	badge?: string;
	children: JSX.Element;
	expanded: boolean;
	label: string;
	onClick?: () => void;
}) {
	return (
		<Button
			aria-current={props.active ? "page" : undefined}
			aria-label={props.badge ? `${props.label}, ${props.badge}` : props.label}
			class={`relative h-10 w-full justify-start px-3 text-left text-muted-foreground hover:bg-muted hover:text-foreground ${
				props.active ? "bg-accent text-primary hover:bg-accent" : ""
			}`}
			onClick={props.onClick}
			title={props.expanded ? undefined : props.label}
			variant="ghost"
		>
			<span class="shrink-0">{props.children}</span>
			<Show when={!props.expanded && props.badge}>
				<span class="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-primary font-semibold text-micro text-primary-foreground ring-2 ring-background">
					{props.badge}
				</span>
			</Show>
			<Show when={props.expanded}>
				<span class="hidden min-w-0 flex-1 truncate text-left xl:block">
					{props.label}
				</span>
				<Show when={props.badge}>
					<span class="hidden min-w-5 items-center justify-center rounded-full bg-primary px-1.5 font-semibold text-label-xs text-primary-foreground xl:flex">
						{props.badge}
					</span>
				</Show>
			</Show>
		</Button>
	);
}

export function DesignSourcesNavigation(props: {
	expanded: boolean;
	onExpandedChange: (expanded: boolean) => void;
	onSelect: (sourceId: string) => void;
	selectedId: string;
}) {
	const [open, setOpen] = createSignal(true);

	return (
		<CollapsibleRoot.Root class="min-h-0" onOpenChange={setOpen} open={open()}>
			<CollapsibleTrigger
				aria-label="Sources"
				class="flex h-10 w-full items-center gap-2 rounded-md px-3 text-left font-medium text-muted-foreground text-sm outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
				onClick={() => {
					if (!props.expanded) props.onExpandedChange(true);
				}}
			>
				<Database aria-hidden="true" class="shrink-0" size={18} />
				<Show when={props.expanded}>
					<span class="hidden min-w-0 flex-1 truncate xl:block">Sources</span>
					<ChevronDown
						aria-hidden="true"
						class={`hidden shrink-0 transition-transform motion-reduce:transition-none xl:block ${
							open() ? "rotate-180" : ""
						}`}
						size={14}
					/>
				</Show>
			</CollapsibleTrigger>
			<CollapsibleContent class="hidden min-h-0 xl:block">
				<div class="ml-4 max-h-menu-compact overflow-y-auto overscroll-contain border-border border-l py-1 pl-2">
					<button
						aria-pressed={props.selectedId === "all" ? "true" : "false"}
						class={`flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring ${
							props.selectedId === "all"
								? "bg-muted font-medium text-primary"
								: "text-muted-foreground hover:bg-muted"
						}`}
						onClick={() => props.onSelect("all")}
						type="button"
					>
						<span class="min-w-0 flex-1 truncate">All media</span>
						<span class="text-muted-foreground text-label-xs">1,248</span>
					</button>
					<For each={MOCK_SOURCES}>
						{(source) => (
							<button
								aria-pressed={props.selectedId === source.id ? "true" : "false"}
								class={`group/source min-h-11 w-full rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${
									props.selectedId === source.id
										? "bg-muted text-primary"
										: "text-muted-foreground hover:bg-muted"
								}`}
								onClick={() => props.onSelect(source.id)}
								type="button"
							>
								<span class="flex min-w-0 items-center gap-2">
									<span
										aria-hidden="true"
										class={`size-1.5 shrink-0 rounded-full ${
											source.status === "online"
												? "bg-primary"
												: "animate-pulse bg-warning-foreground motion-reduce:animate-none"
										}`}
									/>
									<span class="sr-only">
										{source.status === "online" ? "接続中" : "同期中"}
									</span>
									<span class="min-w-0 flex-1 truncate font-medium">
										{source.name}
									</span>
									<span class="text-muted-foreground text-label-xs">
										{source.count}
									</span>
								</span>
								<span class="mt-0.5 block pl-3.5 text-muted-foreground text-label-xs">
									{source.type}
									{source.status === "syncing" ? " · Syncing" : ""}
								</span>
							</button>
						)}
					</For>
				</div>
				<div class="mt-1 grid grid-cols-content-action gap-1 px-2 pl-6">
					<Button
						class="h-8 justify-start px-2 text-xs"
						size="sm"
						variant="ghost"
					>
						<Plus aria-hidden="true" size={14} />
						Add source
					</Button>
					<Button
						aria-label="すべてのソースを同期"
						class="size-8 p-0 text-muted-foreground"
						size="icon"
						variant="ghost"
					>
						<RefreshCw aria-hidden="true" size={14} />
					</Button>
				</div>
			</CollapsibleContent>
		</CollapsibleRoot.Root>
	);
}

export function DesignSidebar(props: {
	activeView: DesignLabView;
	expanded: boolean;
	inboxCount: number;
	onExpandedChange: (expanded: boolean) => void;
	onInboxOpen: () => void;
	onSourceChange: (sourceId: string) => void;
	onViewChange: (view: DesignLabView) => void;
	selectedSourceId: string;
}) {
	return (
		<aside
			aria-label="アプリケーションサイドバー"
			class="hidden min-h-0 flex-col border-border border-r bg-surface-subtle p-2 md:flex"
		>
			<div class="group mb-5 flex h-12 items-center gap-2 px-2">
				<div class="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-white">
					<Image aria-hidden="true" size={17} />
				</div>
				<Show when={props.expanded}>
					<strong class="min-w-0 flex-1 truncate font-semibold text-primary text-base">
						Solid Imager
					</strong>
				</Show>
				<Button
					aria-label={
						props.expanded ? "サイドバーを折りたたむ" : "サイドバーを展開する"
					}
					class={`size-8 shrink-0 p-0 text-muted-foreground hover:bg-muted-foreground ${
						props.expanded
							? "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
							: "opacity-100"
					}`}
					onClick={() => props.onExpandedChange(!props.expanded)}
					size="icon"
					title={props.expanded ? "折りたたむ" : "展開する"}
					variant="ghost"
				>
					<Show fallback={<PanelLeftOpen size={17} />} when={props.expanded}>
						<PanelLeftClose size={17} />
					</Show>
				</Button>
			</div>

			<nav aria-label="デザイン案ナビゲーション" class="space-y-1">
				<SidebarItem
					active={props.activeView === "library"}
					expanded={props.expanded}
					label="Library"
					onClick={() => props.onViewChange("library")}
				>
					<Library aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem
					active={props.activeView === "detail"}
					expanded={props.expanded}
					label="Media Detail"
					onClick={() => props.onViewChange("detail")}
				>
					<Image aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem
					active={props.activeView === "overlays"}
					expanded={props.expanded}
					label="UI Patterns"
					onClick={() => props.onViewChange("overlays")}
				>
					<PanelsTopLeft aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem
					active={props.activeView === "layouts"}
					expanded={props.expanded}
					label="Screen Layouts"
					onClick={() => props.onViewChange("layouts")}
				>
					<Grid3X3 aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem
					active={props.activeView === "interactions"}
					expanded={props.expanded}
					label="Interactions"
					onClick={() => props.onViewChange("interactions")}
				>
					<ArrowDownUp aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem expanded={props.expanded} label="Search">
					<Search aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem
					badge={props.inboxCount > 0 ? String(props.inboxCount) : undefined}
					expanded={props.expanded}
					label="Import inbox"
					onClick={props.onInboxOpen}
				>
					<Inbox aria-hidden="true" size={18} />
				</SidebarItem>
				<DesignSourcesNavigation
					expanded={props.expanded}
					onExpandedChange={props.onExpandedChange}
					onSelect={(sourceId) => {
						props.onSourceChange(sourceId);
						props.onViewChange("library");
					}}
					selectedId={props.selectedSourceId}
				/>
				<SidebarItem
					active={props.activeView === "manager"}
					expanded={props.expanded}
					label="Manager"
					onClick={() => props.onViewChange("manager")}
				>
					<BriefcaseBusiness aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem
					active={props.activeView === "jobs"}
					badge="2"
					expanded={props.expanded}
					label="Jobs"
					onClick={() => props.onViewChange("jobs")}
				>
					<Clock3 aria-hidden="true" size={18} />
				</SidebarItem>
				<SidebarItem
					active={props.activeView === "settings"}
					expanded={props.expanded}
					label="Settings"
					onClick={() => props.onViewChange("settings")}
				>
					<Settings aria-hidden="true" size={18} />
				</SidebarItem>
			</nav>
		</aside>
	);
}
