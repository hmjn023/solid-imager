import { createMemo, createSignal, createStore, For, Show } from "solid-js";
import {
	DesignInspector,
	DesignToolbar,
	ImportInboxDialog,
	MediaTile,
	parseFilterValues,
} from "./design-lab/collection-workspace";
import { JobsScreen } from "./design-lab/jobs-preview";
import { DesignManagerScreen } from "./design-lab/manager-preview";
import { DesignMediaDetailScreen } from "./design-lab/media-detail-preview";
import type {
	DesignFilterState,
	DesignLabView,
	FilterArrayKey,
	FilterToken,
	SearchMode,
} from "./design-lab/mock-data";
import {
	FILTER_FIELDS,
	MOCK_IMPORT_POSTS,
	MOCK_MEDIA,
	MOCK_SOURCES,
} from "./design-lab/mock-data";
import { OverlayPatternsScreen } from "./design-lab/overlay-patterns";
import {
	InteractionPatternsScreen,
	ScreenLayoutsScreen,
} from "./design-lab/patterns-preview";
import { SettingsScreen } from "./design-lab/settings-preview";
import { DesignSidebar } from "./design-lab/sidebar";

export function DesignConceptScreen() {
	const [activeView, setActiveView] = createSignal<DesignLabView>("library");
	const [isImportInboxOpen, setIsImportInboxOpen] = createSignal(false);
	const [sidebarExpanded, setSidebarExpanded] = createSignal(true);
	const [selectedId, setSelectedId] = createSignal(MOCK_MEDIA[0].id);
	const [selectedSourceId, setSelectedSourceId] = createSignal("all");
	const [mode, setMode] = createSignal<SearchMode>("simple");
	const [draft, setDraft] = createSignal("");
	const shellGridColumns = createMemo(() => {
		if (activeView() === "library") {
			return sidebarExpanded()
				? "grid-cols-1 md:grid-cols-[64px_minmax(0,1fr)] xl:grid-cols-[216px_minmax(0,1fr)] 2xl:grid-cols-[216px_minmax(0,1fr)_clamp(20rem,26vw,26rem)]"
				: "grid-cols-1 md:grid-cols-[64px_minmax(0,1fr)] 2xl:grid-cols-[64px_minmax(0,1fr)_clamp(20rem,26vw,26rem)]";
		}
		return sidebarExpanded()
			? "grid-cols-1 md:grid-cols-[64px_minmax(0,1fr)] xl:grid-cols-[216px_minmax(0,1fr)]"
			: "grid-cols-1 md:grid-cols-[64px_minmax(0,1fr)]";
	});
	const [filters, setFilters] = createStore<DesignFilterState>({
		searchQuery: "",
		selectedIps: [],
		selectedCharacters: [],
		selectedTags: ["scenery", "summer"],
		excludeTags: ["R18"],
		selectedAuthors: [],
		selectedProjects: [],
	});
	const selectedMedia = () =>
		MOCK_MEDIA.find((media) => media.id === selectedId()) ?? MOCK_MEDIA[0];
	const selectAdjacentMedia = (offset: -1 | 1) => {
		const currentIndex = MOCK_MEDIA.findIndex(
			(media) => media.id === selectedId(),
		);
		const nextIndex =
			(currentIndex + offset + MOCK_MEDIA.length) % MOCK_MEDIA.length;
		setSelectedId(MOCK_MEDIA[nextIndex].id);
	};
	const selectedSource = () =>
		MOCK_SOURCES.find((source) => source.id === selectedSourceId());
	const selectedSourceName = () => selectedSource()?.name ?? "すべてのメディア";
	const selectedSourceCount = () => selectedSource()?.count ?? 1248;
	const filterTokens = createMemo<FilterToken[]>(() => {
		const tokens: FilterToken[] = [];
		if (filters.searchQuery) {
			tokens.push({
				id: `searchQuery:${filters.searchQuery}`,
				key: "searchQuery",
				prefix: "name",
				value: filters.searchQuery,
			});
		}
		for (const field of FILTER_FIELDS) {
			for (const value of filters[field.key]) {
				tokens.push({
					destructive: field.key === "excludeTags",
					id: `${field.key}:${value}`,
					key: field.key,
					prefix: field.prefix,
					value,
				});
			}
		}
		return tokens;
	});
	const setFilterValues = (key: FilterArrayKey, values: string[]) => {
		setFilters((draft) => {
			draft[key] = [...new Set(values)];
		});
	};
	const addFilterValues = (key: FilterArrayKey, rawValue: string) => {
		const values = parseFilterValues(rawValue);
		if (values.length === 0) return;
		setFilters((draft) => {
			draft[key] = [...new Set([...filters[key], ...values])];
		});
	};
	const removeFilterToken = (token: FilterToken) => {
		if (token.key === "searchQuery") {
			setFilters((draft) => {
				draft.searchQuery = "";
			});
			return;
		}
		const key = token.key;
		setFilters((draft) => {
			draft[key] = draft[key].filter((value) => value !== token.value);
		});
	};
	const clearFilters = () => {
		setFilters((draft) => {
			Object.assign(draft, {
				searchQuery: "",
				selectedIps: [],
				selectedCharacters: [],
				selectedTags: [],
				excludeTags: [],
				selectedAuthors: [],
				selectedProjects: [],
			});
		});
	};
	const submitDraft = () => {
		const parts = draft().match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
		const freeText: string[] = [];

		for (const part of parts) {
			const separatorIndex = part.indexOf(":");
			if (separatorIndex < 1) {
				freeText.push(part);
				continue;
			}

			const prefix = part.slice(0, separatorIndex).toLowerCase();
			const value = part
				.slice(separatorIndex + 1)
				.replace(/^"|"$/g, "")
				.trim();
			if (!value) continue;

			switch (prefix) {
				case "name":
					setFilters((draft) => {
						draft.searchQuery = value;
					});
					break;
				case "tag":
					addFilterValues("selectedTags", value);
					break;
				case "-tag":
					addFilterValues("excludeTags", value);
					break;
				case "ip":
					addFilterValues("selectedIps", value);
					break;
				case "character":
					addFilterValues("selectedCharacters", value);
					break;
				case "author":
					addFilterValues("selectedAuthors", value);
					break;
				case "project":
					addFilterValues("selectedProjects", value);
					break;
				default:
					freeText.push(part);
			}
		}

		if (freeText.length > 0) {
			setFilters((draft) => {
				draft.searchQuery = freeText.join(" ");
			});
		}
		setDraft("");
	};

	return (
		<main
			class={`grid h-dvh overflow-hidden bg-background font-sans text-foreground transition-grid duration-150 motion-reduce:transition-none ${shellGridColumns()}`}
			data-design-lab
		>
			<DesignSidebar
				activeView={activeView()}
				expanded={sidebarExpanded()}
				inboxCount={MOCK_IMPORT_POSTS.length}
				onExpandedChange={setSidebarExpanded}
				onInboxOpen={() => setIsImportInboxOpen(true)}
				onSourceChange={setSelectedSourceId}
				onViewChange={setActiveView}
				selectedSourceId={selectedSourceId()}
			/>

			<Show
				fallback={
					activeView() === "detail" ? (
						<DesignMediaDetailScreen
							media={selectedMedia()}
							onBack={() => setActiveView("library")}
							onNext={() => selectAdjacentMedia(1)}
							onPrevious={() => selectAdjacentMedia(-1)}
						/>
					) : activeView() === "overlays" ? (
						<OverlayPatternsScreen onOpenJobs={() => setActiveView("jobs")} />
					) : activeView() === "layouts" ? (
						<ScreenLayoutsScreen />
					) : activeView() === "manager" ? (
						<DesignManagerScreen />
					) : activeView() === "jobs" ? (
						<JobsScreen />
					) : activeView() === "settings" ? (
						<SettingsScreen />
					) : (
						<InteractionPatternsScreen />
					)
				}
				when={activeView() === "library"}
			>
				<section class="flex min-h-0 min-w-0 flex-col bg-background">
					<DesignToolbar
						draft={draft()}
						filterTokens={filterTokens()}
						filters={filters}
						mode={mode()}
						onClearFilters={clearFilters}
						onDraftChange={setDraft}
						onDraftSubmit={submitDraft}
						onModeChange={setMode}
						onRemoveToken={removeFilterToken}
						onValuesChange={setFilterValues}
						sourceName={selectedSourceName()}
					/>
					<div class="flex items-center justify-between px-4 pt-3 pb-2 text-xs">
						<p class="text-muted-foreground">
							{selectedSourceCount().toLocaleString()}件
						</p>
						<p class="hidden text-muted-foreground sm:block">
							デザインラボ・モックデータ
						</p>
					</div>
					<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 scrollbar-stable">
						<div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
							<For each={MOCK_MEDIA}>
								{(media) => (
									<MediaTile
										media={media}
										onSelect={() => setSelectedId(media.id)}
										selected={selectedId() === media.id}
									/>
								)}
							</For>
						</div>
					</div>
				</section>

				<div class="hidden min-h-0 2xl:block">
					<DesignInspector
						media={selectedMedia()}
						onOpenDetail={() => setActiveView("detail")}
					/>
				</div>
			</Show>

			<ImportInboxDialog
				onOpenChange={setIsImportInboxOpen}
				open={isImportInboxOpen()}
			/>
		</main>
	);
}
