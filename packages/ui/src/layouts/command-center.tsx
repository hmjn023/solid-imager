import BookOpen from "@lucide/solid/icons/book-open";
import { t } from "@solid-imager/i18n";
import { useNavigate } from "@tanstack/solid-router";
import {
	type Component,
	createEffect,
	createMemo,
	createSignal,
	For,
	onCleanup,
	Show,
} from "solid-js";
import {
	CommandDialog,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandShortcut,
} from "../primitives/command";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import { requestManagerCategory } from "../screens/manager/category-link";
import type { ManagerCategoryValue } from "../screens/manager/types";
import { setThemePreference } from "../shared/theme";
import {
	getShortcutDefinitionsForGroup,
	SHORTCUT_GROUPS,
	shortcutGroupLabel,
	type ShortcutId,
} from "../shortcuts/definitions";
import { ShortcutKbd } from "../shortcuts/shortcut-kbd";
import {
	ArrowDownUp,
	Binary,
	Bot,
	BriefcaseBusiness,
	ChartColumn,
	CircleHelp,
	Clock3,
	CopyCheck,
	Folder,
	Image,
	Library,
	Palette,
	PanelLeftClose,
	Plus,
	ScanFace,
	Settings,
	Sparkles,
	Tag,
	UserRound,
} from "../workspace/icons";

export type CommandCenterProps = {
	helpOpen: boolean;
	onAddSource: () => void;
	onHelpOpenChange: (open: boolean) => void;
	onPaletteOpenChange: (open: boolean) => void;
	onToggleSidebar: () => void;
	paletteOpen: boolean;
};

type PaletteActionGroup = "Navigate" | "Manager" | "Actions";

type PaletteAction = {
	group: PaletteActionGroup;
	icon: Component<{ class?: string; size?: number | string }>;
	id: string;
	keywords: string[];
	label: string;
	opensDialog?: boolean;
	run: () => void;
	shortcutId?: ShortcutId;
};

const PALETTE_GROUPS: readonly PaletteActionGroup[] = [
	"Navigate",
	"Manager",
	"Actions",
];

function paletteGroupLabel(group: PaletteActionGroup): string {
	switch (group) {
		case "Actions":
			return t("entityPanel.actions");
		case "Manager":
			return t("commandCenter.managerGroup");
		default:
			return t("commandCenter.navigateGroup");
	}
}

const MANAGER_PALETTE_ITEMS: readonly {
	category: ManagerCategoryValue;
	icon: Component<{ class?: string; size?: number | string }>;
	keywords: string[];
	label: () => string;
}[] = [
	{
		category: "projects",
		icon: Folder,
		keywords: ["projects", "collections", "work", "manager"],
		label: () => t("labels.projects"),
	},
	{
		category: "ips",
		icon: Library,
		keywords: ["ip", "ips", "series", "franchises", "manager"],
		label: () => t("labels.ips"),
	},
	{
		category: "characters",
		icon: ScanFace,
		keywords: ["characters", "people", "subjects", "manager"],
		label: () => t("labels.characters"),
	},
	{
		category: "authors",
		icon: UserRound,
		keywords: ["authors", "artists", "accounts", "external", "manager"],
		label: () => t("types.authorsAndExternalAccounts"),
	},
	{
		category: "tags",
		icon: Tag,
		keywords: ["tags", "library", "manager"],
		label: () => t("relations.libraryTags"),
	},
	{
		category: "tagDictionary",
		icon: BookOpen,
		keywords: ["tags", "dictionary", "translation", "aliases", "manager"],
		label: () => t("tagDictionary.title"),
	},
	{
		category: "clustering",
		icon: Sparkles,
		keywords: ["clustering", "character", "groups", "ccip", "manager"],
		label: () => t("jobTypes.character_clustering"),
	},
	{
		category: "tagging",
		icon: Bot,
		keywords: ["tagging", "bulk", "batch", "ai", "manager"],
		label: () => t("jobTypes.bulk_tagging_parent"),
	},
	{
		category: "vectors",
		icon: Binary,
		keywords: ["vectors", "embeddings", "similarity", "ccip", "manager"],
		label: () => t("types.vectorExtraction"),
	},
	{
		category: "thumbnails",
		icon: Image,
		keywords: ["thumbnails", "cache", "warmup", "images", "manager"],
		label: () => t("types.thumbnails"),
	},
	{
		category: "duplicates",
		icon: CopyCheck,
		keywords: ["duplicates", "matching", "dedupe", "cleanup", "manager"],
		label: () => t("types.duplicates"),
	},
	{
		category: "transfer",
		icon: ArrowDownUp,
		keywords: ["transfer", "export", "import", "restore", "backup", "manager"],
		label: () => t("types.dataTransfer"),
	},
];

export function CommandCenter(props: CommandCenterProps) {
	const navigate = useNavigate();
	const [query, setQuery] = createSignal("");
	const openManagerCategory = (category: ManagerCategoryValue) => {
		requestManagerCategory(category);
		void navigate({ to: "/manager" });
	};
	const actions = createMemo<PaletteAction[]>(() => {
		const libraryLabel = t("navigation.library");
		const managerLabel = t("navigation.manager");
		const statisticsLabel = t("navigation.statistics");
		const jobsLabel = t("navigation.jobs");
		const pixivLabel = t("sidebar.pixiv");
		const settingsLabel = t("navigation.settings");
		const addSourceLabel = t("commandCenter.addMediaSource");
		const toggleSidebarLabel = t("definitions.toggleSidebar");
		const themeSystemLabel = t("commandCenter.themeSystem");
		const themeLightLabel = t("commandCenter.themeLight");
		const themeDarkLabel = t("commandCenter.themeDark");
		const keyboardShortcutsLabel = t("configScreen.keyboardShortcuts");

		return [
			{
				group: "Navigate",
				icon: Library,
				id: "library",
				keywords: [libraryLabel, "media", "images", "search", "browse"],
				label: libraryLabel,
				run: () => void navigate({ to: "/search" }),
				shortcutId: "goLibrary",
			},
			{
				group: "Navigate",
				icon: BriefcaseBusiness,
				id: "manager",
				keywords: [
					managerLabel,
					"projects",
					"characters",
					"ips",
					"bulk",
					"organize",
				],
				label: managerLabel,
				run: () => void navigate({ to: "/manager" }),
				shortcutId: "goManager",
			},
			{
				group: "Navigate",
				icon: ChartColumn,
				id: "statistics",
				keywords: [
					statisticsLabel,
					...t("commandCenter.statisticsImportsRankingsLibrary")
						.split(/\s+/)
						.filter(Boolean),
				],
				label: statisticsLabel,
				run: () => void navigate({ to: "/statistics" }),
			},
			{
				group: "Navigate",
				icon: Clock3,
				id: "jobs",
				keywords: [jobsLabel, "background", "activity", "downloads", "queue"],
				label: jobsLabel,
				run: () => void navigate({ to: "/jobs" }),
				shortcutId: "goJobs",
			},
			{
				group: "Navigate",
				icon: Palette,
				id: "pixiv",
				keywords: [pixivLabel, "pixiv", "artwork", "ranking", "bookmarks"],
				label: pixivLabel,
				run: () => void navigate({ to: "/pixiv" }),
			},
			{
				group: "Navigate",
				icon: Settings,
				id: "settings",
				keywords: [settingsLabel, "preferences", "keyboard", "key", "bindings"],
				label: settingsLabel,
				run: () => void navigate({ to: "/config" }),
				shortcutId: "goSettings",
			},
			...MANAGER_PALETTE_ITEMS.map((item) => {
				const label = item.label();
				return {
					group: "Manager" as const,
					icon: item.icon,
					id: `manager-${item.category}`,
					keywords: [label, ...item.keywords],
					label,
					run: () => openManagerCategory(item.category),
				};
			}),
			{
				group: "Actions",
				icon: Plus,
				id: "add-media-source",
				keywords: [addSourceLabel, "import", "folder", "library"],
				label: addSourceLabel,
				opensDialog: true,
				run: () => props.onAddSource(),
			},
			{
				group: "Actions",
				icon: PanelLeftClose,
				id: "toggle-sidebar",
				keywords: [toggleSidebarLabel, "collapse", "expand", "navigation"],
				label: toggleSidebarLabel,
				run: () => props.onToggleSidebar(),
				shortcutId: "toggleSidebar",
			},
			{
				group: "Actions",
				icon: Palette,
				id: "theme-system",
				keywords: [themeSystemLabel, "theme", "system", "auto", "appearance"],
				label: themeSystemLabel,
				run: () => {
					setThemePreference("system");
				},
			},
			{
				group: "Actions",
				icon: Palette,
				id: "theme-light",
				keywords: [themeLightLabel, "theme", "light", "bright", "appearance"],
				label: themeLightLabel,
				run: () => {
					setThemePreference("light");
				},
			},
			{
				group: "Actions",
				icon: Palette,
				id: "theme-dark",
				keywords: [themeDarkLabel, "theme", "dark", "night", "appearance"],
				label: themeDarkLabel,
				run: () => {
					setThemePreference("dark");
				},
			},
			{
				group: "Actions",
				icon: CircleHelp,
				id: "keyboard-shortcuts",
				keywords: [
					keyboardShortcutsLabel,
					"keyboard",
					"keys",
					"help",
					"reference",
				],
				label: keyboardShortcutsLabel,
				opensDialog: true,
				run: () => props.onHelpOpenChange(true),
				shortcutId: "shortcutHelp",
			},
		];
	});
	const actionsByGroup = createMemo<
		Record<PaletteActionGroup, PaletteAction[]>
	>(() => ({
		Actions: actions().filter((action) => action.group === "Actions"),
		Manager: actions().filter((action) => action.group === "Manager"),
		Navigate: actions().filter((action) => action.group === "Navigate"),
	}));
	let pendingDialogAction: (() => void) | undefined;
	onCleanup(() => {
		pendingDialogAction = undefined;
	});
	const runAction = (action: PaletteAction) => {
		if (action.opensDialog) pendingDialogAction = action.run;
		props.onPaletteOpenChange(false);
		if (!action.opensDialog) action.run();
	};
	const completePaletteChange = (open: boolean) => {
		if (open || !pendingDialogAction) return;
		// A motionless close can notify completion before the SDK restores focus.
		queueMicrotask(() => {
			const action = pendingDialogAction;
			pendingDialogAction = undefined;
			if (!props.paletteOpen) action?.();
		});
	};

	createEffect(
		() => props.paletteOpen,
		(open) => {
			if (open) pendingDialogAction = undefined;
			else setQuery("");
		},
	);

	return (
		<>
			<CommandDialog
				description={t("commandCenter.searchNavigationAndApplicationActions")}
				loop
				onOpenChange={props.onPaletteOpenChange}
				onOpenChangeComplete={completePaletteChange}
				open={props.paletteOpen}
				title={t("sidebar.quickActions")}
				query={query()}
				onQueryChange={setQuery}
			>
				<div class="workspace-theme flex min-h-0 flex-1 flex-col text-popover-foreground">
					<CommandInput
						aria-label={t("commandCenter.searchQuickActions")}
						autofocus
						class="pr-9"
						placeholder={t("commandCenter.searchActions")}
					/>
					<CommandList
						class="max-h-menu-small overscroll-contain p-1 scrollbar-stable"
						label={t("sidebar.quickActions")}
					>
						<CommandEmpty class="px-3 py-8 text-muted-foreground">
							{t("commandCenter.noMatchingAction")}
						</CommandEmpty>
						<For each={PALETTE_GROUPS}>
							{(group) => (
								<CommandGroup heading={paletteGroupLabel(group)}>
									<For each={actionsByGroup()[group]}>
										{(action) => {
											const Icon = action.icon;
											return (
												<CommandItem
													class="gap-3"
													keywords={action.keywords}
													label={action.label}
													onSelect={() => runAction(action)}
													value={action.id}
												>
													<Icon aria-hidden="true" class="shrink-0" size={20} />
													<span class="min-w-0 flex-1 truncate">
														{action.label}
													</span>
													<Show when={action.shortcutId}>
														{(shortcutId) => (
															<CommandShortcut class="shrink-0 tracking-normal">
																<ShortcutKbd shortcutId={shortcutId()} />
															</CommandShortcut>
														)}
													</Show>
												</CommandItem>
											);
										}}
									</For>
								</CommandGroup>
							)}
						</For>
					</CommandList>
				</div>
			</CommandDialog>

			<Dialog onOpenChange={props.onHelpOpenChange} open={props.helpOpen}>
				<DialogContent class="workspace-theme max-w-2xl overflow-hidden p-0">
					<DialogHeader class="border-border border-b px-5 py-4 pr-12">
						<DialogTitle>{t("configScreen.keyboardShortcuts")}</DialogTitle>
						<DialogDescription>
							{t(
								"commandCenter.useTheseCommandsAnywhereTheyApplyCustomizeThemIn",
							)}
						</DialogDescription>
					</DialogHeader>
					<div class="max-h-menu-tall overflow-y-auto overscroll-contain px-5 pb-5 scrollbar-stable">
						<For each={SHORTCUT_GROUPS}>
							{(group) => (
								<section class="pt-5">
									<h3 class="mb-2 font-semibold text-muted-foreground text-xs">
										{shortcutGroupLabel(group)}
									</h3>
									<ul class="divide-y divide-border rounded-lg border border-border bg-background">
										<For each={getShortcutDefinitionsForGroup(group)}>
											{(definition) => (
												<li class="flex min-w-0 items-center gap-4 px-3 py-2.5">
													<div class="min-w-0 flex-1">
														<div class="font-medium text-sm">
															{definition.label}
														</div>
														<p class="truncate text-muted-foreground text-xs">
															{definition.description}
														</p>
													</div>
													<ShortcutKbd shortcutId={definition.id} />
												</li>
											)}
										</For>
									</ul>
								</section>
							)}
						</For>
					</div>
				</DialogContent>
			</Dialog>
		</>
	);
}
