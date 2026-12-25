import { cn } from "../utils/cn";
import { Link, useLocation } from "@tanstack/solid-router";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { SidebarMenuButton, SidebarMenuItem } from "../primitives/sidebar";
import {
	BriefcaseBusiness,
	ChartColumn,
	Clock3,
	Library,
	Settings,
} from "../workspace/icons";

export const NAVIGATION_ITEMS = [
	{
		icon: Library,
		labelKey: "navigation.library",
		shortcutId: "goLibrary",
		to: "/search",
	},
	{
		icon: BriefcaseBusiness,
		labelKey: "navigation.manager",
		shortcutId: "goManager",
		to: "/manager",
	},
	{
		icon: ChartColumn,
		labelKey: "navigation.statistics",
		shortcutId: undefined,
		to: "/statistics",
	},
	{
		icon: Clock3,
		labelKey: "navigation.jobs",
		shortcutId: "goJobs",
		to: "/jobs",
	},
	{
		icon: Settings,
		labelKey: "navigation.settings",
		shortcutId: "goSettings",
		to: "/config",
	},
] as const;

export function NavigationItem(props: {
	accessibleLabel?: string;
	badge?: JSX.Element;
	children?: JSX.Element;
	collapsedBadge?: JSX.Element;
	expanded: boolean;
	icon: typeof Library;
	label: string;
	onClick?: () => void;
	to: string;
}) {
	const active = useLocation({
		select: ({ pathname }) =>
			pathname === props.to ||
			(props.to !== "/search" && pathname.startsWith(`${props.to}/`)),
	});
	const Icon = props.icon;
	const accessibleLabel = () => props.accessibleLabel ?? props.label;

	return (
		<SidebarMenuItem>
			<SidebarMenuButton
				aria-current={active() ? "page" : undefined}
				aria-label={accessibleLabel()}
				as={Link}
				preload="intent"
				class={cn(
					"relative h-11 font-medium md:h-10",
					props.expanded ? "px-3" : "justify-center px-0",
					active() ? "text-primary" : "text-muted-foreground",
				)}
				isActive={active()}
				onClick={props.onClick}
				tooltip={accessibleLabel()}
				tooltipDisabled={props.expanded}
				to={props.to}
			>
				<Icon aria-hidden="true" class="shrink-0" size={18} />
				<span
					class="workspace-nav-label min-w-0 flex-1 truncate"
					aria-hidden={props.expanded ? undefined : "true"}
				>
					{props.label}
				</span>
				<Show when={props.expanded}>{props.badge}</Show>
				<Show when={!props.expanded}>{props.collapsedBadge}</Show>
				<Show when={props.expanded}>{props.children}</Show>
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}
