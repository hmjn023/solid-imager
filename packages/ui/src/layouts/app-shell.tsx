import { t } from "@solid-imager/i18n";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import { createDialogController } from "@ui-sdk/solid/dialog";
import type { Accessor, ParentProps } from "solid-js";
import type { JSX } from "@solidjs/web";
import {
	createMemo,
	lazy,
	Loading,
	Show,
	createEffect,
	createContext,
	createSignal,
	onSettled,
	useContext,
} from "solid-js";
import type { UseSourcesPageResult } from "../hooks/use-sources-page";
import { PendingDownloadsProvider } from "../imports/pending-downloads-indicator-core";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "../primitives/sheet";
import { createAppShortcut } from "../shortcuts/create-app-shortcut";
import { SidebarProvider, useIsMobile } from "../primitives/sidebar";
import { SourceDeleteModal } from "../sources/source-delete-modal";

import { readUiStorageValue, UI_STORAGE_KEYS } from "../shared/ui-storage";
import { AddSourceContext } from "../workspace/add-source-context";
import { CommandCenter } from "./command-center";
import { MobileHeader } from "./mobile-header";
import { type JobsBadgeCounts, Sidebar } from "./sidebar";
const SourceFormModal = lazy(async () => ({
	default: (await import("../sources/source-form-modal")).SourceFormModal,
}));

export type { JobsBadgeCounts } from "./sidebar";

/** Provides live active/failed job counts to the shared workspace sidebar. */
export const JobsBadgeContext = createContext<Accessor<
	JobsBadgeCounts | undefined
> | null>(null);

export type AppShellProps = ParentProps<{
	apiDocsHref?: string;
	jobsCounts?: Accessor<JobsBadgeCounts | undefined>;
	mediaSources: Accessor<SafeMediaSource[]>;
	onNavigate?: (to: "/search" | "/manager" | "/jobs" | "/config") => void;
	renderPendingDownloadsIndicator?: (compact: Accessor<boolean>) => JSX.Element;
	serverConnectionsHref?: string;
	sourcePage: UseSourcesPageResult;
	lockSourcePath?: boolean;
	statusIndicator?: JSX.Element;
}>;

/** Workspace-themed frame used while a client is loading or configuring. */
export function WorkspaceSetupFrame(props: ParentProps) {
	return (
		<div class="workspace-theme flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
			<main
				class="min-h-0 min-w-0 flex-1 overflow-auto"
				id="main-content"
				tabindex={-1}
			>
				{props.children}
			</main>
		</div>
	);
}

/**
 * The shared workspace frame used by the web and Desktop SPA clients.
 *
 * Source fetching and mutations stay in each app's adapter. The shell owns the
 * presentation state (sidebar, mobile drawer, command palette, shortcuts, and
 * source dialogs) so the two clients render the same workspace.
 */
export function AppShell(props: AppShellProps) {
	const formRequested = createMemo(
		(previous?: boolean) => previous || props.sourcePage.showFormModal(),
	);
	const [sidebarExpanded, setSidebarExpanded] = createSignal(true);
	let lastExpanded = true;
	const mobileMenu = createDialogController();
	const [commandPaletteOpen, setCommandPaletteOpen] = createSignal(false);
	const [shortcutHelpOpen, setShortcutHelpOpen] = createSignal(false);

	// Keep dialogs mounted after the first request for exit animations and focus return.
	const isMobile = useIsMobile();
	const drawerRequested = createMemo(
		(previous?: boolean) => previous || isMobile(),
	);
	const deleteRequested = createMemo(
		(previous?: boolean) => previous || props.sourcePage.showDeleteModal(),
	);
	const commandsRequested = createMemo(
		(previous?: boolean) =>
			previous || commandPaletteOpen() || shortcutHelpOpen(),
	);

	const toggleSidebar = () => setSidebarExpanded((expanded) => !expanded);
	const navigate = () => mobileMenu.close();

	createAppShortcut(
		"commandPalette",
		() => setCommandPaletteOpen((open) => !open),
		() => ({
			ignoreInputs: false,
			allowWhenSuspended: commandPaletteOpen(),
		}),
	);
	createAppShortcut("shortcutHelp", () => setShortcutHelpOpen(true));
	createAppShortcut("toggleSidebar", toggleSidebar);
	if (props.sourcePage && props.onNavigate) {
		createAppShortcut("goLibrary", () => props.onNavigate?.("/search"));
		createAppShortcut("goManager", () => props.onNavigate?.("/manager"));
		createAppShortcut("goJobs", () => props.onNavigate?.("/jobs"));
		createAppShortcut("goSettings", () => props.onNavigate?.("/config"));
	}

	onSettled(() => {
		try {
			const storedPreference = readUiStorageValue(
				localStorage,
				UI_STORAGE_KEYS.sidebarExpanded,
			);
			lastExpanded = storedPreference !== "false";
			setSidebarExpanded(lastExpanded);
		} catch {
			// Storage can be unavailable in hardened browser contexts.
		}
	});
	createEffect(sidebarExpanded, (expanded) => {
		if (expanded === lastExpanded) return;
		lastExpanded = expanded;
		try {
			localStorage.setItem(UI_STORAGE_KEYS.sidebarExpanded, String(expanded));
		} catch {
			// Storage can be unavailable in hardened browser contexts.
		}
	});

	const inheritedJobsCounts = useContext(JobsBadgeContext);
	const resolvedJobsCounts = () =>
		props.jobsCounts?.() ?? inheritedJobsCounts?.();

	const renderWorkspace = () => {
		const sourcePage = props.sourcePage;

		return (
			<PendingDownloadsProvider>
				<SidebarProvider
					class={`workspace-theme workspace-columns grid h-dvh min-h-0 overflow-hidden bg-background text-foreground ${
						sidebarExpanded()
							? "md:grid-cols-app-sidebar"
							: "md:grid-cols-app-sidebar-collapsed"
					}`}
					data-design="workspace"
					enableKeyboardShortcut={false}
					onOpenChange={setSidebarExpanded}
					open={sidebarExpanded()}
				>
					<button
						class="sr-only rounded-md border border-border bg-popover text-popover-foreground shadow focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-app-overlay focus:px-4 focus:py-2 focus:ring-2 focus:ring-ring"
						onClick={(event) => {
							event.preventDefault();
							const mainContent = document.getElementById("main-content");
							mainContent?.focus({ preventScroll: true });
						}}
						type="button"
					>
						{t("appShell.skipToMainContent")}
					</button>
					<Sidebar
						apiDocsHref={props.apiDocsHref}
						aria-label={t("appShell.applicationSidebar")}
						as="aside"
						class="hidden border-border border-r md:flex"
						expanded={sidebarExpanded()}
						jobsCounts={resolvedJobsCounts()}
						mediaSources={props.mediaSources()}
						scanProgress={sourcePage.scanProgress?.()}
						onAddSource={sourcePage.handleAddSource}
						onCollapseToggle={toggleSidebar}
						onDeleteSource={sourcePage.handleDeleteSource}
						onEditSource={sourcePage.handleEditSource}
						onOpenCommandPalette={() => setCommandPaletteOpen(true)}
						onSyncSource={(source) => void sourcePage.handleSyncSource(source)}
						renderPendingDownloadsIndicator={
							props.renderPendingDownloadsIndicator
						}
						serverConnectionsHref={props.serverConnectionsHref}
					/>

					<div class="flex min-h-0 min-w-0 flex-col">
						<MobileHeader
							menuController={mobileMenu}
							onOpenCommandPalette={() => setCommandPaletteOpen(true)}
							renderPendingDownloadsIndicator={
								props.renderPendingDownloadsIndicator
							}
						/>
						{props.statusIndicator}
						<main
							class="min-h-0 min-w-0 flex-1 overflow-hidden"
							id="main-content"
							tabindex={-1}
						>
							<AddSourceContext value={sourcePage.handleAddSource}>
								{props.children}
							</AddSourceContext>
						</main>
					</div>

					<Show when={drawerRequested()}>
						<Sheet controller={mobileMenu}>
							<SheetContent
								class="workspace-theme overflow-hidden p-0"
								position="left"
							>
								<SheetHeader class="sr-only">
									<SheetTitle>{t("appShell.navigation")}</SheetTitle>
									<SheetDescription>
										{t("appShell.chooseAScreenAndMediaSource")}
									</SheetDescription>
								</SheetHeader>
								<Sidebar
									apiDocsHref={props.apiDocsHref}
									expanded
									inDrawer
									jobsCounts={resolvedJobsCounts()}
									mediaSources={props.mediaSources()}
									scanProgress={sourcePage.scanProgress?.()}
									onAddSource={sourcePage.handleAddSource}
									onCollapseToggle={undefined}
									onDeleteSource={sourcePage.handleDeleteSource}
									onEditSource={sourcePage.handleEditSource}
									onNavigate={navigate}
									onOpenCommandPalette={() => setCommandPaletteOpen(true)}
									onSyncSource={(source) =>
										void sourcePage.handleSyncSource(source)
									}
									renderPendingDownloadsIndicator={
										props.renderPendingDownloadsIndicator
									}
									serverConnectionsHref={props.serverConnectionsHref}
								/>
							</SheetContent>
						</Sheet>
					</Show>

					<Show when={formRequested()}>
						<Loading>
							<SourceFormModal
								lockSourcePath={props.lockSourcePath}
								editingSource={sourcePage.editingSource()}
								isOpen={sourcePage.showFormModal()}
								onClose={() => sourcePage.setShowFormModal(false)}
								onSubmit={sourcePage.handleFormSubmit}
							/>
						</Loading>
					</Show>
					<Show when={deleteRequested()}>
						<SourceDeleteModal
							isDeleting={sourcePage.isDeleting()}
							isOpen={sourcePage.showDeleteModal()}
							onClose={() => sourcePage.setShowDeleteModal(false)}
							onConfirm={(event) => {
								void sourcePage.handleDeleteConfirm(event);
							}}
							sourceToDelete={sourcePage.deletingSource()}
						/>
					</Show>
					<Show when={commandsRequested()}>
						<CommandCenter
							helpOpen={shortcutHelpOpen()}
							onAddSource={sourcePage.handleAddSource}
							onHelpOpenChange={setShortcutHelpOpen}
							onPaletteOpenChange={setCommandPaletteOpen}
							onToggleSidebar={toggleSidebar}
							paletteOpen={commandPaletteOpen()}
						/>
					</Show>
				</SidebarProvider>
			</PendingDownloadsProvider>
		);
	};

	return renderWorkspace();
}
