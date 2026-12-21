import type { MediaDetails } from "@solid-imager/core/media";
import type {
	MediaRegion,
	RegionChange,
	RegionSimilarityStatus,
	RegionTarget,
} from "@solid-imager/core/tagging";
import { t } from "@solid-imager/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/solid-router";
import { createSignal } from "solid-js";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { regionChanged } from "../media/character-crop-modal";
import { MediaDetailToolbar } from "../media/media-detail-layout";
import {
	MediaRuntimeContext,
	type MediaRuntimeValue,
} from "../media/media-runtime-context";
import { MediaSidebar } from "../media/media-sidebar";
import { MediaViewer } from "../media/media-viewer";
import {
	searchQueryKeys,
	sourceMediaQueryKeys,
} from "../query-options/search-query";
import { MediaDetailScreen } from "../screens/media-detail-screen";
import { renderComponent } from "./render-component";

const MEDIA_ID = "01950000-0000-7000-8000-000000000001";
const SOURCE_ID = "01950000-0000-7000-8000-000000000099";
const REGION_ID = "01950000-0000-7000-8000-000000000002";
const REGION_2_ID = "01950000-0000-7000-8000-000000000006";
const IP_ID = "01950000-0000-7000-8000-000000000003";
const CHAR_ID = "01950000-0000-7000-8000-000000000004";
const TAG_ID = "01950000-0000-7000-8000-000000000005";
const CAT_ID = "01950000-0000-7000-8000-000000000007";

// 240x320 SVG data URL so preview + crop look crisp without external network access.
const SAMPLE_SVG_URL = `data:image/svg+xml;utf8,${encodeURIComponent(
	`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">
		<rect width="240" height="320" fill="#eef6f4"/>
		<circle cx="80" cy="110" r="46" fill="#08766a"/>
		<rect x="44" y="164" width="72" height="110" rx="16" fill="#426d86"/>
		<circle cx="170" cy="120" r="40" fill="#d97757"/>
		<rect x="138" y="168" width="64" height="100" rx="14" fill="#59615d"/>
	</svg>`,
)}`;

const TINY_PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function createRegion(overrides: Partial<MediaRegion> = {}): MediaRegion {
	return {
		id: REGION_ID,
		mediaId: MEDIA_ID,
		revision: 1,
		state: "registered",
		kind: "manual",
		box: { x: 0.12, y: 0.18, width: 0.4, height: 0.7 },
		stale: false,
		sourceWidth: 240,
		sourceHeight: 320,
		score: 0.94,
		detector: "dghs-person-m",
		detectorVersion: "v1.1",
		manualReason: null,
		label: "Rurino",
		description: "",
		favorite: false,
		rating: 0,
		viewedAt: null,
		links: [
			{
				kind: "tag",
				id: TAG_ID,
				name: "smile",
				origin: "ai",
				confidence: 0.889,
			},
		],
		...overrides,
	};
}

async function mountRegionInspectorHarness(
	onTestFinished: (fn: () => void) => void,
	options?: {
		initialHash?: string;
		initialRegions?: MediaRegion[];
		similarityStatus?: () => Promise<RegionSimilarityStatus>;
		onChangeRegion?: (
			input: RegionChange,
			defaultImpl: (input: RegionChange) => Promise<MediaRegion[]>,
		) => Promise<MediaRegion[]>;
		onQueueRegionTags?: (input: {
			targets: Array<{ id: string; mediaId: string; revision: number }>;
			register?: boolean;
		}) => Promise<{ jobIds: string[] }>;
	},
) {
	await page.viewport(1280, 800);
	let regions: MediaRegion[] = options?.initialRegions ?? [
		createRegion(),
		createRegion({
			id: REGION_2_ID,
			label: "",
			state: "candidate",
			box: { x: 0.54, y: 0.22, width: 0.34, height: 0.65 },
			score: 0.86,
			links: [],
		}),
	];
	const calls: RegionChange[] = [];
	const onSearchTag = vi.fn();

	const ip = {
		id: IP_ID,
		name: "love_live!",
		description: null,
		source: "manual" as const,
		createdAt: new Date(),
		updatedAt: new Date(),
	};
	const character = {
		id: CHAR_ID,
		name: "osawa_rurino",
		description: null,
		source: "manual" as const,
		ips: [ip],
		createdAt: new Date(),
		updatedAt: new Date(),
	};

	const media = {
		id: MEDIA_ID,
		mediaSourceId: SOURCE_ID,
		fileName: "sample-illustration.png",
		filePath: "sample-illustration.png",
		mediaType: "image",
		width: 240,
		height: 320,
		fileSize: 128_400,
		createdAt: new Date("2026-12-17T10:00:00Z"),
		indexedAt: new Date("2026-12-17T10:05:00Z"),
		modifiedAt: new Date("2026-12-17T10:00:00Z"),
		description: "Sample media description",
		ips: [ip],
		characters: [character],
		authors: [],
		urls: [],
		tags: [
			{
				id: TAG_ID,
				name: "smile",
				type: "positive" as const,
				source: "AI" as const,
				confidence: 0.89,
			},
		],
		activity: {
			favorite: false,
			rating: 4,
			viewCount: 8,
			lastViewedAt: new Date("2026-12-17T15:00:00Z"),
		},
		generationInfo: null,
	} as unknown as MediaDetails;

	const updateRow = (
		id: string,
		updater: (row: MediaRegion) => MediaRegion,
	) => {
		regions = regions.map((row) => (row.id === id ? updater(row) : row));
	};

	const defaultChangeRegion = async (input: RegionChange) => {
		calls.push(input);
		if (input.action === "view") {
			const targetRows = getRegionsFor(input.mediaId).map((row) =>
				row.id === input.id
					? { ...row, viewedAt: new Date().toISOString() }
					: row,
			);
			setRegionsFor(input.mediaId, targetRows);
			return targetRows;
		}
		if (input.action === "metadata") {
			const target = regions.find((r) => r.id === input.id);
			expect(input.revision).toBe(target?.revision);
			updateRow(input.id, (row) => ({
				...row,
				revision: row.revision + 1,
				...input.metadata,
			}));
			return regions;
		}
		if (input.action === "state") {
			const target = regions.find((r) => r.id === input.id);
			expect(input.revision).toBe(target?.revision);
			updateRow(input.id, (row) => ({
				...row,
				revision: row.revision + 1,
				state: input.state,
			}));
			return regions;
		}
		if (input.action === "edit") {
			const target = regions.find((r) => r.id === input.id);
			expect(input.revision).toBe(target?.revision);
			updateRow(input.id, (row) => ({
				...row,
				revision: row.revision + 1,
				box: input.box,
			}));
			return regions;
		}
		if (input.action === "link") {
			const target = regions.find((r) => r.id === input.id);
			expect(input.revision).toBe(target?.revision);
			updateRow(input.id, (row) => ({
				...row,
				revision: row.revision + 1,
				links: input.remove
					? row.links.filter(
							(item) =>
								!(item.kind === input.kind && item.id === input.targetId),
						)
					: [
							...row.links,
							{
								kind: input.kind,
								id: input.targetId,
								name:
									input.kind === "ip"
										? ip.name
										: input.kind === "character"
											? character.name
											: input.kind === "category"
												? "illustration"
												: input.targetId,
								origin: "manual" as const,
								confidence: null,
							},
						],
			}));
			return regions;
		}
		if (input.action === "tags") {
			const target = regions.find((r) => r.id === input.id);
			expect(input.revision).toBe(target?.revision);
			updateRow(input.id, (row) => ({
				...row,
				revision: row.revision + 1,
				links: [
					...row.links.filter((item) => item.kind !== "tag"),
					...input.entries.map((entry, idx) => ({
						kind: "tag" as const,
						id: `01950000-0000-7000-8000-00000000010${idx}`,
						name: entry.name,
						origin: "manual" as const,
						confidence: null,
					})),
				],
			}));
			return regions;
		}
		return regions;
	};

	const regionTargets = vi.fn(
		async (input: { kind: RegionTarget["kind"]; query: string }) => {
			if (input.kind === "category") {
				return [
					{
						kind: "category" as const,
						id: CAT_ID,
						name: "illustration",
					},
				];
			}
			return [];
		},
	);

	const listRegions = vi.fn(async () => regions);
	const renderRegion = vi.fn(async () => ({
		bbox: { x1: 0, y1: 0, x2: 1, y2: 1 },
		label: "person",
		score: 1,
		width: 1,
		height: 1,
		format: "png" as const,
		imageBase64: TINY_PNG,
	}));
	const queueRegionTags = vi.fn(
		async (input: {
			targets: Array<{ id: string; mediaId: string; revision: number }>;
			register?: boolean;
		}) => {
			if (options?.onQueueRegionTags) {
				return options.onQueueRegionTags(input);
			}
			if (input.register) {
				const targetIds = new Set(input.targets.map((target) => target.id));
				regions = regions.map((row) =>
					targetIds.has(row.id)
						? { ...row, revision: row.revision + 1, state: "registered" }
						: row,
				);
			}
			return { jobIds: [] };
		},
	);
	const runtime = {
		client: {
			media: {
				recordView: vi.fn(async () => ({
					viewCount: 9,
					lastViewedAt: new Date("2026-12-17T15:01:00Z"),
					favorite: false,
					rating: 4,
				})),
				updatePreferences: vi.fn(async () => ({
					viewCount: 9,
					lastViewedAt: new Date("2026-12-17T15:01:00Z"),
					favorite: false,
					rating: 4,
				})),
			},
			ai: {
				regionSimilarityStatus:
					options?.similarityStatus ??
					(async () => ({ status: "ready", model: "ccip" })),
				listRegions,
				regionTargets,
				renderRegion,
				queueRegionTags,
				changeRegion: vi.fn(async (input: RegionChange) =>
					options?.onChangeRegion
						? options.onChangeRegion(input, defaultChangeRegion)
						: defaultChangeRegion(input),
				),
			},
		},
		contentUrl: () => SAMPLE_SVG_URL,
	} as unknown as MediaRuntimeValue;

	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const [currentMediaId, setCurrentMediaId] = createSignal(MEDIA_ID);
	const mediaById = new Map<string, MediaDetails>([[MEDIA_ID, media]]);
	const regionsByMediaId = new Map<string, MediaRegion[]>([
		[MEDIA_ID, regions],
	]);
	const getRegionsFor = (mediaId: string) =>
		mediaId === MEDIA_ID ? regions : (regionsByMediaId.get(mediaId) ?? []);
	const setRegionsFor = (mediaId: string, next: MediaRegion[]) => {
		if (mediaId === MEDIA_ID) regions = next;
		else regionsByMediaId.set(mediaId, next);
	};
	listRegions.mockImplementation(async (input?: { mediaId?: string }) =>
		input?.mediaId ? getRegionsFor(input.mediaId) : regions,
	);
	queryClient.setQueryData(["mediaDetails", SOURCE_ID, MEDIA_ID], media);

	const rootRoute = createRootRoute();
	const indexRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/",
		component: () => (
			<div class="flex h-dvh flex-col bg-background text-foreground">
				<MediaDetailScreen
					mediaId={currentMediaId}
					mediaSourceId={() => SOURCE_ID}
					transport={{ listen: () => () => {} }}
					mediaDetailsQueryOptions={(sourceId, mediaId) => ({
						queryKey: ["mediaDetails", sourceId, mediaId],
						queryFn: async () => mediaById.get(mediaId) ?? media,
					})}
					renderHeader={(details) => (
						<MediaDetailToolbar
							title={details.fileName}
							sourceName="Local"
							onBack={() => {}}
						/>
					)}
					renderMediaViewer={(details) => (
						<MediaViewer
							source={{ type: "image", url: SAMPLE_SVG_URL }}
							fileName={details.fileName}
							width={details.width ?? undefined}
							height={details.height ?? undefined}
						/>
					)}
					renderMediaSidebar={(details) => (
						<MediaSidebar
							media={details}
							activityApi={runtime.client.media}
							projects={[]}
							allProjects={[]}
							allIps={[ip]}
							allCharacters={[character]}
							onSearchTag={onSearchTag}
							onPositiveTagsUpdate={async () => {}}
							onDescriptionUpdate={async () => {}}
							onProjectAdd={async () => {}}
							onProjectRemove={async () => {}}
							onProjectCreate={async () => ({ id: crypto.randomUUID() })}
							onIpAdd={async () => {}}
							onIpRemove={async () => {}}
							onIpCreate={async () => ({ id: crypto.randomUUID() })}
							onCharacterAdd={async () => {}}
							onCharacterRemove={async () => {}}
							onCharacterCreate={async () => ({ id: crypto.randomUUID() })}
						/>
					)}
				/>
			</div>
		),
	});
	const searchRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/search",
		component: () => <div data-testid="search-route">Search</div>,
	});
	const router = createRouter({
		routeTree: rootRoute.addChildren([indexRoute, searchRoute]),
		history: createMemoryHistory({
			initialEntries: [`/${options?.initialHash ?? `#region-${REGION_ID}`}`],
		}),
	});
	await router.load();

	const dispose = renderComponent(() => (
		<QueryClientProvider client={queryClient}>
			<MediaRuntimeContext value={runtime}>
				<RouterProvider router={router} />
			</MediaRuntimeContext>
		</QueryClientProvider>
	));
	onTestFinished(() => {
		dispose();
		queryClient.clear();
	});

	return {
		calls,
		ip,
		character,
		onSearchTag,
		listRegions,
		renderRegion,
		queueRegionTags,
		queryClient,
		router,
		getRegions: () => regions,
		setRegions: (next: MediaRegion[]) => {
			regions = next;
		},
		switchMedia: async (
			nextMediaId: string,
			nextRegions: MediaRegion[],
			nextHash: string,
		) => {
			const nextMedia = {
				...media,
				id: nextMediaId,
				fileName: `media-${nextMediaId}.png`,
			} as unknown as MediaDetails;
			mediaById.set(nextMediaId, nextMedia);
			regionsByMediaId.set(nextMediaId, nextRegions);
			queryClient.setQueryData(
				["mediaDetails", SOURCE_ID, nextMediaId],
				nextMedia,
			);
			await router.navigate({ to: "/", hash: nextHash });
			setCurrentMediaId(nextMediaId);
		},
	};
}

test("moves focus between detail tabs and switches only on activation", async ({
	onTestFinished,
}) => {
	await mountRegionInspectorHarness(onTestFinished);
	const list = page.getByRole("tablist", {
		name: t("mediaDetailLayout.metadata"),
	});
	const media = list.getByRole("tab", { name: t("configScreen.media") });
	const regions = list.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	await expect.element(regions).toHaveAttribute("aria-selected", "true");
	await expect.element(media).toHaveAttribute("tabindex", "-1");
	regions.element().focus();
	await userEvent.keyboard("{ArrowLeft}");
	await expect.element(media).toHaveFocus();
	await expect.element(regions).toHaveAttribute("aria-selected", "true");
	await userEvent.keyboard("{Enter}");
	await expect.element(media).toHaveAttribute("aria-selected", "true");
	await expect
		.element(
			page.getByRole("tabpanel", {
				name: t("configScreen.media"),
				exact: true,
			}),
		)
		.toBeVisible();
	await userEvent.keyboard("{ArrowRight}");
	await expect.element(regions).toHaveFocus();
	await userEvent.keyboard(" ");
	await expect.element(regions).toHaveAttribute("aria-selected", "true");
});

test("displays and edits region relations, tags, and metadata in the integrated Regions tab without a sidebar thumbnail", async ({
	onTestFinished,
}) => {
	const { calls, ip, character, onSearchTag } =
		await mountRegionInspectorHarness(onTestFinished);

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const mediaTab = page.getByRole("tab", { name: t("configScreen.media") });
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");

	// Crop preview lives in the main workspace, not inside the sidebar inspector
	const sidebar = page.getByRole("complementary");
	await expect
		.element(
			page.getByRole("heading", { name: t("regions.preview"), exact: true }),
		)
		.toBeVisible();
	expect(sidebar.element().querySelectorAll("img")).toHaveLength(0);

	// Displays tag using MediaTagBadge with search action
	const tagSearchButton = sidebar.getByRole("button", {
		name: t("mediaSidebar.searchTagValue", { value0: "smile" }),
	});
	await expect.element(tagSearchButton).toBeVisible();
	await tagSearchButton.click();
	expect(onSearchTag).toHaveBeenCalledExactlyOnceWith("smile");

	// Toggles favorite and rating immediately like MediaActivityControls
	const favoriteToggle = sidebar.getByRole("button", {
		name: t("mediaActivityControls.favorite"),
	});
	await expect.element(favoriteToggle).toHaveAttribute("aria-pressed", "false");
	await favoriteToggle.click();
	await expect.element(favoriteToggle).toHaveAttribute("aria-pressed", "true");
	await sidebar
		.getByRole("radio", {
			name: t("mediaActivityControls.stars", { count: 4 }),
		})
		.click();
	await expect
		.element(
			sidebar.getByRole("button", { name: t("mediaActivityControls.unrated") }),
		)
		.toHaveAttribute("aria-pressed", "false");

	// Edits name and description in sidebar using MediaSidebar-style edit/save flow
	const editButtons = sidebar.getByRole("button", {
		name: t("actions.edit"),
		exact: true,
	});
	await editButtons.nth(0).click();
	const nameInput = sidebar.getByRole("textbox", {
		name: t("labels.name"),
		exact: true,
	});
	await nameInput.fill("Rurino Osawa");
	await sidebar
		.getByRole("button", { name: t("actions.save"), exact: true })
		.click();
	await expect
		.element(sidebar.getByText("Rurino Osawa", { exact: true }))
		.toBeVisible();

	await editButtons.nth(1).click();
	const descriptionInput = sidebar.getByRole("textbox", {
		name: t("labels.description"),
		exact: true,
	});
	await descriptionInput.fill("Center character");
	await sidebar
		.getByRole("button", { name: t("actions.save"), exact: true })
		.click();
	await expect
		.element(sidebar.getByText("Center character", { exact: true }))
		.toBeVisible();

	// Edits relations using RelationsEditor
	await editButtons.nth(2).click();
	const relationsDialog = page.getByRole("dialog", {
		name: t("relationsEditor.editRelations"),
	});
	await expect.element(relationsDialog).toBeVisible();
	await relationsDialog
		.getByRole("tab", { name: new RegExp(t("labels.characters")) })
		.click();
	await relationsDialog.getByText(character.name, { exact: true }).click();
	await relationsDialog
		.getByRole("button", { name: t("actions.saveChanges") })
		.click();
	await expect.element(relationsDialog).not.toBeInTheDocument();

	await expect
		.element(sidebar.getByText(character.name, { exact: true }))
		.toBeVisible();
	await expect
		.element(sidebar.getByText(ip.name, { exact: true }))
		.toBeVisible();
	expect(calls.filter((call) => call.action === "link")).toHaveLength(2);

	// Edits tags using MediaTagEditor
	await editButtons.nth(3).click();
	const tagDialog = page.getByRole("dialog", {
		name: t("mediaTagEditor.title"),
	});
	await expect.element(tagDialog).toBeVisible();
	const tagInput = tagDialog.getByRole("combobox", {
		name: t("mediaTagEditor.tagNames"),
	});
	await tagInput.fill("green_ascot");
	await tagDialog.getByRole("button", { name: t("actions.add") }).click();
	await tagDialog.getByRole("button", { name: t("actions.save") }).click();
	await expect.element(tagDialog).not.toBeInTheDocument();

	await expect
		.element(
			sidebar.getByRole("button", {
				name: t("mediaSidebar.searchTagValue", { value0: "green_ascot" }),
			}),
		)
		.toBeVisible();
	expect(calls.some((call) => call.action === "tags")).toBe(true);

	// Crop preview opens the shared ImageLightboxDialog with zoom and Escape close
	const cropViewerButton = page
		.getByRole("button", {
			name: t("mediaViewer.openValueImageViewer", {
				value0: "Rurino Osawa",
			}),
		})
		.first();
	await cropViewerButton.click();
	const lightboxDialog = page.getByRole("dialog", { name: "Rurino Osawa" });
	await expect.element(lightboxDialog).toBeVisible();
	await lightboxDialog
		.getByRole("button", { name: t("mediaViewer.zoomIn") })
		.click();
	await expect.element(lightboxDialog.getByText("125%")).toBeVisible();
	await userEvent.keyboard("{Escape}");
	await expect.element(lightboxDialog).not.toBeInTheDocument();

	// Switching to Media tab shows media metadata and viewer, hiding region workspace
	await mediaTab.click();
	await expect.element(mediaTab).toHaveAttribute("aria-selected", "true");
	await expect
		.element(sidebar.getByText("Sample media description", { exact: true }))
		.toBeVisible();
	await expect
		.element(
			page.getByRole("button", { name: t("regions.detect"), exact: true }),
		)
		.not.toBeInTheDocument();
});

test("protects unsaved drafts during batch exclude, preserves failed box edits, manages category links, and serializes updates", async ({
	onTestFinished,
}) => {
	let failBoxEdit = false;
	const { calls, listRegions, getRegions } = await mountRegionInspectorHarness(
		onTestFinished,
		{
			onChangeRegion: async (input, defaultImpl) => {
				if (input.action === "edit" && failBoxEdit) {
					throw new Error("Box edit failed");
				}
				return defaultImpl(input);
			},
		},
	);

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	const sidebar = page.getByRole("complementary");

	// M3: Adds and removes a category on the region via extra links section
	await sidebar
		.getByRole("button", { name: t("actions.add"), exact: true })
		.click();
	const targetInput = sidebar.getByRole("textbox", {
		name: t("regions.targets"),
	});
	await targetInput.fill("ill");
	await sidebar
		.getByRole("button", { name: t("actions.search"), exact: true })
		.click();
	await sidebar.getByRole("button", { name: /\+ illustration/ }).click();
	await expect.element(sidebar.getByText(/illustration/)).toBeVisible();
	expect(
		calls.some(
			(c) =>
				c.action === "link" &&
				c.kind === "category" &&
				c.targetId === CAT_ID &&
				!c.remove,
		),
	).toBe(true);
	await sidebar
		.getByRole("button", {
			name: t("relationsEditor.removeSelection", { name: "illustration" }),
		})
		.click();
	expect(
		calls.some(
			(c) =>
				c.action === "link" &&
				c.kind === "category" &&
				c.targetId === CAT_ID &&
				c.remove,
		),
	).toBe(true);

	// H2: Unsaved name draft triggers confirmation dialog before excluding active region
	await sidebar
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const nameInput = sidebar.getByRole("textbox", {
		name: t("labels.name"),
		exact: true,
	});
	await nameInput.fill("Unsaved Draft");
	await page.getByRole("checkbox", { name: /Rurino/ }).click();
	await page.getByRole("button", { name: t("regions.exclude") }).click();
	const confirmDialog = page.getByRole("alertdialog");
	await expect.element(confirmDialog).toBeVisible();
	await confirmDialog
		.getByRole("button", { name: t("mediaSidebar.stay") })
		.click();
	await expect.element(confirmDialog).not.toBeInTheDocument();
	await expect.element(nameInput).toHaveValue("Unsaved Draft");
	expect(calls.some((c) => c.action === "state")).toBe(false);

	// M6: Stale background listRegions response does not overwrite newer committed metadata save
	const snapshotBeforeSave = getRegions();
	let resolveStaleRead: ((rows: MediaRegion[]) => void) | undefined;
	listRegions.mockImplementationOnce(
		() =>
			new Promise<MediaRegion[]>((resolve) => {
				resolveStaleRead = resolve;
			}),
	);
	await sidebar
		.getByRole("button", { name: t("actions.cancel"), exact: true })
		.click();
	await sidebar
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	await sidebar
		.getByRole("textbox", { name: t("labels.name"), exact: true })
		.fill("Serialized Name");
	await sidebar
		.getByRole("button", { name: t("actions.save"), exact: true })
		.click();
	await expect
		.element(sidebar.getByText("Serialized Name", { exact: true }))
		.toBeVisible();
	resolveStaleRead?.(snapshotBeforeSave);
	await expect
		.element(sidebar.getByText("Serialized Name", { exact: true }))
		.toBeVisible();

	// M2: Failed box edit keeps RegionBoxEditor open and displays error
	failBoxEdit = true;
	await page
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const saveBoxButton = page.getByRole("button", {
		name: t("actions.save"),
		exact: true,
	});
	await expect.element(saveBoxButton).toBeVisible();
	await saveBoxButton.click();
	await expect
		.element(page.getByRole("alert").first())
		.toHaveTextContent("Box edit failed");
	await expect.element(saveBoxButton).toBeVisible();
	await page
		.getByRole("button", { name: t("actions.cancel"), exact: true })
		.click();
});

test("waits for extraction after saving and searches with the available model", async ({
	onTestFinished,
}) => {
	let status: RegionSimilarityStatus = { status: "missing" };
	const { router } = await mountRegionInspectorHarness(onTestFinished, {
		similarityStatus: async () => status,
		onQueueRegionTags: async () => {
			status = { status: "pending" };
			return { jobIds: [] };
		},
	});
	const button = page.getByRole("button", { name: t("regions.similar") });
	await expect
		.element(page.getByText(t("regions.similarityMissing")))
		.toBeVisible();
	await expect.element(button).toBeDisabled();
	await page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("article")
		.first()
		.getByRole("checkbox")
		.click();
	await page.getByRole("button", { name: t("regions.register") }).click();
	await expect
		.element(page.getByText(t("regions.similarityPending")))
		.toBeVisible();
	await expect.element(button).toBeDisabled();
	status = { status: "ready", model: "embeddinggemma2" };
	await expect.element(button, { timeout: 5000 }).toBeEnabled();
	await button.click();
	await expect.element(page.getByTestId("search-route")).toBeVisible();
	expect(router.state.location.pathname).toBe("/search");
	const { searchState } = await import("../stores/search-store");
	expect(searchState.similarityModel).toBe("embeddinggemma2");
});

test("can retry a failed similarity status request without navigating", async ({
	onTestFinished,
}) => {
	const check = vi
		.fn(async (): Promise<RegionSimilarityStatus> => ({
			status: "ready",
			model: "ccip",
		}))
		.mockRejectedValueOnce(new Error("offline"));
	await mountRegionInspectorHarness(onTestFinished, {
		similarityStatus: check,
	});
	const button = page.getByRole("button", { name: t("regions.similar") });
	await expect
		.element(page.getByText(t("regions.similarityCheckFailed")))
		.toBeVisible();
	await expect.element(button).toBeDisabled();
	await page.getByRole("button", { name: t("actions.retry") }).click();
	await expect.element(button).toBeEnabled();
	await expect
		.element(page.getByText(t("regions.similarityReadyCcip")))
		.toBeVisible();
});

test("keeps similarity disabled when extraction failed", async ({
	onTestFinished,
}) => {
	await mountRegionInspectorHarness(onTestFinished, {
		similarityStatus: async () => ({ status: "failed" }),
	});
	await expect
		.element(page.getByText(t("regions.similarityFailed")))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: t("regions.similar") }))
		.toBeDisabled();
});

test("navigates to /search with region similarity state and preserves sibling DOM & preview cache", async ({
	onTestFinished,
}) => {
	const { renderRegion, router } =
		await mountRegionInspectorHarness(onTestFinished);
	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const mediaTab = page.getByRole("tab", { name: t("configScreen.media") });
	const sidebar = page.getByRole("complementary");

	// Wait for both region crops to load once
	await expect.poll(() => renderRegion.mock.calls.length).toBe(2);
	const articles = page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("article");
	await expect.element(articles.nth(1)).toBeVisible();
	const siblingArticleBefore = articles.nth(1).element();
	const siblingImgBefore = siblingArticleBefore.querySelector("img");
	expect(siblingImgBefore).not.toBeNull();

	// Updating active region favorite does NOT recreate sibling card/img or re-render crops
	await sidebar
		.getByRole("button", { name: t("mediaActivityControls.favorite") })
		.click();
	await expect
		.element(
			sidebar.getByRole("button", {
				name: t("mediaActivityControls.favorite"),
			}),
		)
		.toHaveAttribute("aria-pressed", "true");
	expect(articles.nth(1).element()).toBe(siblingArticleBefore);
	expect(siblingArticleBefore.querySelector("img")).toBe(siblingImgBefore);
	expect(renderRegion.mock.calls.length).toBe(2);

	// Switching Media -> Regions tab does NOT re-fetch crop previews
	await mediaTab.click();
	await expect.element(mediaTab).toHaveAttribute("aria-selected", "true");
	await regionsTab.click();
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect.element(articles.nth(1)).toBeVisible();
	expect(renderRegion.mock.calls.length).toBe(2);

	// Dedicated "region gallery" modal button is removed
	await expect
		.element(page.getByRole("button", { name: t("regions.gallery") }))
		.not.toBeInTheDocument();

	// Clicking "Find similar regions" navigates to /search with region anchor state (no modal)
	const { searchState } = await import("../stores/search-store");
	await page.getByRole("button", { name: t("regions.similar") }).click();
	await expect.element(page.getByTestId("search-route")).toBeVisible();
	expect(router.state.location.pathname).toBe("/search");
	expect(searchState.similarityAnchorMediaId).toBe(MEDIA_ID);
	expect(searchState.similarityAnchorRegionId).toBe(REGION_ID);
});

test("applies pending metadata save before running a queued box edit and batch exclude", async ({
	onTestFinished,
}) => {
	const metadataStarted = Promise.withResolvers<void>();
	const releaseMetadata = Promise.withResolvers<void>();
	let holdFirstMetadata = true;
	const { calls } = await mountRegionInspectorHarness(onTestFinished, {
		onChangeRegion: async (input, defaultImpl) => {
			if (input.action === "metadata" && holdFirstMetadata) {
				holdFirstMetadata = false;
				metadataStarted.resolve();
				await releaseMetadata.promise;
			}
			return defaultImpl(input);
		},
	});

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	const sidebar = page.getByRole("complementary");

	// Start a favorite save and hold it in flight
	await sidebar
		.getByRole("button", { name: t("mediaActivityControls.favorite") })
		.click();
	await metadataStarted.promise;

	// While metadata save is pending (mutating=true, busy=false), queue an exclude on the same region
	await page.getByRole("checkbox", { name: /Rurino/ }).click();
	await page.getByRole("button", { name: t("regions.exclude") }).click();

	// Release the metadata save; the queued exclude must see revision 2 (not stale revision 1)
	releaseMetadata.resolve();
	await expect
		.poll(() => calls.find((c) => c.action === "state"))
		.toMatchObject({
			action: "state",
			id: REGION_ID,
			revision: 2,
			state: "excluded",
		});
	await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

test("protects unsaved box-editor adjustments from tab switch and clears state on cancel", async ({
	onTestFinished,
}) => {
	await mountRegionInspectorHarness(onTestFinished);
	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const mediaTab = page.getByRole("tab", { name: t("configScreen.media") });
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");

	await page
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const widthInput = page.getByRole("spinbutton", { name: t("regions.width") });
	await expect.element(widthInput).toBeEnabled();
	await widthInput.fill("50");
	await userEvent.tab();
	await expect.element(widthInput).toHaveValue(50);

	// Switching to Media tab prompts before discarding the adjusted box draft
	await mediaTab.click();
	const confirmDialog = page.getByRole("alertdialog");
	await expect.element(confirmDialog).toBeVisible();
	await confirmDialog
		.getByRole("button", { name: t("mediaSidebar.stay") })
		.click();
	await expect.element(confirmDialog).not.toBeInTheDocument();
	await expect.element(widthInput).toHaveValue(50);

	// Explicit cancel clears box dirty state so tab switching proceeds immediately
	await page
		.getByRole("button", { name: t("actions.cancel"), exact: true })
		.click();
	await mediaTab.click();
	await expect.element(confirmDialog).not.toBeInTheDocument();
	await expect.element(mediaTab).toHaveAttribute("aria-selected", "true");
});

test("keeps edit-start revision when box changes in background, and adopts latest revision for metadata-only reloads", async ({
	onTestFinished,
}) => {
	const { calls, listRegions, getRegions, setRegions } =
		await mountRegionInspectorHarness(onTestFinished, {
			onChangeRegion: async (input, defaultImpl) => {
				if (input.action === "edit") {
					const target = getRegions().find((r) => r.id === input.id);
					if (input.revision !== target?.revision) {
						calls.push(input);
						throw new Error("Revision conflict");
					}
				}
				return defaultImpl(input);
			},
		});

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const sidebar = page.getByRole("complementary");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect
		.poll(() => listRegions.mock.calls.length)
		.toBeGreaterThanOrEqual(1);

	// Part A: background reload changes box coordinates and revision while box editor is open
	await page
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const widthInput = page.getByRole("spinbutton", { name: t("regions.width") });
	await expect.element(widthInput).toBeEnabled();
	await widthInput.fill("50");
	await userEvent.tab();
	await expect.element(widthInput).toHaveValue(50);

	const readsBeforeBoxReload = listRegions.mock.calls.length;
	setRegions(
		getRegions().map((row) =>
			row.id === REGION_ID
				? {
						...row,
						revision: 2,
						box: { x: 0.1, y: 0.18, width: 0.45, height: 0.7 },
					}
				: row,
		),
	);
	regionChanged.dispatchEvent(new Event("change"));
	await expect
		.poll(() => listRegions.mock.calls.length)
		.toBeGreaterThan(readsBeforeBoxReload);

	const saveBoxButton = page.getByRole("button", {
		name: t("actions.save"),
		exact: true,
	});
	await saveBoxButton.click();
	await expect
		.element(page.getByRole("alert").first())
		.toHaveTextContent("Revision conflict");
	expect(calls.filter((c) => c.action === "edit")).toEqual([
		expect.objectContaining({
			action: "edit",
			id: REGION_ID,
			revision: 1,
		}),
	]);
	await expect.element(widthInput).toHaveValue(50);
	await page
		.getByRole("button", { name: t("actions.cancel"), exact: true })
		.click();

	// Part B: background reload changes only metadata (box & manualReason unchanged)
	await page
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	await expect.element(widthInput).toBeEnabled();
	await widthInput.fill("60");
	await userEvent.tab();
	await expect.element(widthInput).toHaveValue(60);

	const readsBeforeMetaReload = listRegions.mock.calls.length;
	setRegions(
		getRegions().map((row) =>
			row.id === REGION_ID
				? {
						...row,
						revision: 3,
						label: "Updated externally",
					}
				: row,
		),
	);
	regionChanged.dispatchEvent(new Event("change"));
	await expect
		.poll(() => listRegions.mock.calls.length)
		.toBeGreaterThan(readsBeforeMetaReload);
	await expect
		.element(sidebar.getByText("Updated externally", { exact: true }))
		.toBeVisible();

	await saveBoxButton.click();
	await expect.element(widthInput).not.toBeInTheDocument();
	await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
	const editCalls = calls.filter((c) => c.action === "edit");
	expect(editCalls).toHaveLength(2);
	expect(editCalls[1]).toMatchObject({
		action: "edit",
		id: REGION_ID,
		revision: 3,
	});
});

test("disables manual add and detect actions while editing a region box", async ({
	onTestFinished,
}) => {
	await mountRegionInspectorHarness(onTestFinished);
	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");

	const manualButton = page.getByRole("button", {
		name: t("regions.manual"),
		exact: true,
	});
	const detectButton = page.getByRole("button", {
		name: t("regions.detect"),
		exact: true,
	});
	await expect.element(manualButton).toBeEnabled();
	await expect.element(detectButton).toBeEnabled();

	await page
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const widthInput = page.getByRole("spinbutton", { name: t("regions.width") });
	await expect.element(widthInput).toBeEnabled();
	await widthInput.fill("50");
	await userEvent.tab();

	await expect.element(manualButton).toBeDisabled();
	await expect.element(detectButton).toBeDisabled();
	await expect.element(widthInput).toHaveValue(50);

	await page
		.getByRole("button", { name: t("actions.cancel"), exact: true })
		.click();
	await expect.element(manualButton).toBeEnabled();
	await expect.element(detectButton).toBeEnabled();
});

test("preserves unsaved-change protection when confirmed batch exclude fails", async ({
	onTestFinished,
}) => {
	const { calls } = await mountRegionInspectorHarness(onTestFinished, {
		onChangeRegion: async (input, defaultImpl) => {
			if (input.action === "state") {
				calls.push(input);
				throw new Error("Exclude failed");
			}
			return defaultImpl(input);
		},
	});
	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const mediaTab = page.getByRole("tab", { name: t("configScreen.media") });
	const sidebar = page.getByRole("complementary");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");

	await sidebar
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const nameInput = sidebar.getByRole("textbox", {
		name: t("labels.name"),
		exact: true,
	});
	await nameInput.fill("Unsaved Draft");

	await page.getByRole("checkbox", { name: /Rurino/ }).click();
	await page.getByRole("button", { name: t("regions.exclude") }).click();
	const confirmDialog = page.getByRole("alertdialog");
	await expect.element(confirmDialog).toBeVisible();
	await confirmDialog
		.getByRole("button", { name: t("mediaSidebar.leave") })
		.click();

	await expect.poll(() => calls.some((c) => c.action === "state")).toBe(true);
	await expect
		.element(page.getByRole("alert").first())
		.toHaveTextContent("Exclude failed");
	await expect.element(nameInput).toHaveValue("Unsaved Draft");

	// Switching to Media tab must still prompt because dirty protection was not cleared
	await mediaTab.click();
	await expect.element(confirmDialog).toBeVisible();
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
});

test("keeps active registered region and unsaved draft when batchRegister promotes an earlier-sorted candidate", async ({
	onTestFinished,
}) => {
	const { queueRegionTags } = await mountRegionInspectorHarness(
		onTestFinished,
		{
			initialHash: "#regions",
			initialRegions: [
				createRegion({
					id: REGION_2_ID,
					label: "Earlier Candidate",
					state: "candidate",
					box: { x: 0.54, y: 0.22, width: 0.34, height: 0.65 },
					score: 0.86,
					links: [],
				}),
				createRegion({
					id: REGION_ID,
					label: "Later Registered",
					state: "registered",
				}),
			],
		},
	);

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const sidebar = page.getByRole("complementary");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect
		.element(sidebar.getByText("Later Registered", { exact: true }))
		.toBeVisible();

	// Edit the auto-selected registered region's name without saving
	await sidebar
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const nameInput = sidebar.getByRole("textbox", {
		name: t("labels.name"),
		exact: true,
	});
	await nameInput.fill("Unsaved Draft");

	// Register the earlier-sorted candidate via batchRegister
	const articles = page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("article");
	await articles.nth(0).getByRole("checkbox").click();
	await page.getByRole("button", { name: t("regions.register") }).click();

	await expect.poll(() => queueRegionTags.mock.calls.length).toBe(1);
	await expect
		.element(
			articles.nth(0).getByRole("button", {
				name: "1 · Earlier Candidate",
				exact: true,
			}),
		)
		.toBeVisible();
	await expect
		.element(
			articles.nth(0).getByRole("button", {
				name: "1 · Earlier Candidate",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(
			articles.nth(1).getByRole("button", {
				name: "2 · Later Registered",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "true");
	await expect.element(nameInput).toHaveValue("Unsaved Draft");
});

test("invalidates search caches on region mutations but not on view action", async ({
	onTestFinished,
}) => {
	const { calls, queryClient } =
		await mountRegionInspectorHarness(onTestFinished);
	const searchKey = [...searchQueryKeys.all(), { kind: "ordinary" }] as const;
	const sourceKey = [
		...sourceMediaQueryKeys.forSource(SOURCE_ID),
		{ kind: "ordinary" },
	] as const;
	const seedCaches = () => {
		queryClient.setQueryData(searchKey, { pages: [] });
		queryClient.setQueryData(sourceKey, { pages: [] });
	};
	const expectCachesInvalidated = (expected: boolean) => {
		expect(queryClient.getQueryState(searchKey)?.isInvalidated).toBe(expected);
		expect(queryClient.getQueryState(sourceKey)?.isInvalidated).toBe(expected);
	};

	seedCaches();
	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const sidebar = page.getByRole("complementary");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect.poll(() => calls.some((c) => c.action === "view")).toBe(true);
	expectCachesInvalidated(false);

	// Metadata save invalidates both caches
	await sidebar
		.getByRole("button", { name: t("mediaActivityControls.favorite") })
		.click();
	await expect
		.poll(() => queryClient.getQueryState(searchKey)?.isInvalidated)
		.toBe(true);
	expectCachesInvalidated(true);

	// Link save invalidates both caches
	seedCaches();
	expectCachesInvalidated(false);
	await sidebar
		.getByRole("button", { name: t("actions.add"), exact: true })
		.click();
	await sidebar
		.getByRole("textbox", { name: t("regions.targets") })
		.fill("ill");
	await sidebar
		.getByRole("button", { name: t("actions.search"), exact: true })
		.click();
	await sidebar.getByRole("button", { name: /\+ illustration/ }).click();
	await expect
		.poll(() => queryClient.getQueryState(searchKey)?.isInvalidated)
		.toBe(true);
	expectCachesInvalidated(true);

	// Tag save invalidates both caches
	seedCaches();
	expectCachesInvalidated(false);
	await sidebar
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.nth(3)
		.click();
	const tagDialog = page.getByRole("dialog", {
		name: t("mediaTagEditor.title"),
	});
	await tagDialog
		.getByRole("combobox", { name: t("mediaTagEditor.tagNames") })
		.fill("ribbon");
	await tagDialog.getByRole("button", { name: t("actions.add") }).click();
	await tagDialog.getByRole("button", { name: t("actions.save") }).click();
	await expect.element(tagDialog).not.toBeInTheDocument();
	await expect
		.poll(() => queryClient.getQueryState(searchKey)?.isInvalidated)
		.toBe(true);
	expectCachesInvalidated(true);

	// State change (exclude) invalidates both caches
	seedCaches();
	expectCachesInvalidated(false);
	await page.getByRole("checkbox", { name: /Rurino/ }).click();
	await page.getByRole("button", { name: t("regions.exclude") }).click();
	await expect
		.poll(() => queryClient.getQueryState(searchKey)?.isInvalidated)
		.toBe(true);
	expectCachesInvalidated(true);
});

test("ignores clicking the already auto-selected region on #regions without clearing dirty state", async ({
	onTestFinished,
}) => {
	await mountRegionInspectorHarness(onTestFinished, {
		initialHash: "#regions",
	});
	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const mediaTab = page.getByRole("tab", { name: t("configScreen.media") });
	const sidebar = page.getByRole("complementary");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");

	await sidebar
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const nameInput = sidebar.getByRole("textbox", {
		name: t("labels.name"),
		exact: true,
	});
	await nameInput.fill("Unsaved Draft");

	// Click the already-active region button in the preview list
	const activeRegionButton = page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("button", { name: "1 · Rurino", exact: true });
	await expect
		.element(activeRegionButton)
		.toHaveAttribute("aria-pressed", "true");
	await activeRegionButton.click();

	const confirmDialog = page.getByRole("alertdialog");
	await expect.element(confirmDialog).not.toBeInTheDocument();
	await expect.element(nameInput).toHaveValue("Unsaved Draft");

	// Dirty protection must still be active when switching to the Media tab
	await mediaTab.click();
	await expect.element(confirmDialog).toBeVisible();
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
});

test("keeps fallback active region B and unsaved draft when previously explicit #region-A is excluded, restored, and re-registered", async ({
	onTestFinished,
}) => {
	const { queueRegionTags } = await mountRegionInspectorHarness(
		onTestFinished,
		{
			initialHash: `#region-${REGION_ID}`,
			initialRegions: [
				createRegion({
					id: REGION_ID,
					label: "Region A",
					state: "registered",
				}),
				createRegion({
					id: REGION_2_ID,
					label: "Region B",
					state: "registered",
					box: { x: 0.54, y: 0.22, width: 0.34, height: 0.65 },
					score: 0.86,
					links: [],
				}),
			],
		},
	);

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const sidebar = page.getByRole("complementary");
	const previews = page.getByRole("region", { name: t("regions.previews") });
	const articles = previews.getByRole("article");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect
		.element(sidebar.getByText("Region A", { exact: true }))
		.toBeVisible();

	// Exclude explicitly selected Region A -> active falls back to Region B
	await articles.nth(0).getByRole("checkbox").click();
	await page.getByRole("button", { name: t("regions.exclude") }).click();
	await expect
		.element(sidebar.getByText("Region B", { exact: true }))
		.toBeVisible();

	// Type an unsaved name draft in Region B
	await sidebar
		.getByRole("button", { name: t("actions.edit"), exact: true })
		.first()
		.click();
	const nameInput = sidebar.getByRole("textbox", {
		name: t("labels.name"),
		exact: true,
	});
	await nameInput.fill("Unsaved B Draft");

	// Show excluded, restore Region A to candidate, and re-register Region A
	await page.getByRole("checkbox", { name: t("regions.showExcluded") }).click();
	await expect
		.element(
			articles.nth(0).getByRole("button", { name: t("regions.restore") }),
		)
		.toBeVisible();
	await articles
		.nth(0)
		.getByRole("button", { name: t("regions.restore") })
		.click();
	await expect
		.element(articles.nth(0).getByText(t("regions.candidate"), { exact: true }))
		.toBeVisible();

	await articles.nth(0).getByRole("checkbox").click();
	await page.getByRole("button", { name: t("regions.register") }).click();
	await expect.poll(() => queueRegionTags.mock.calls.length).toBe(1);

	await expect
		.element(
			articles.nth(0).getByRole("button", {
				name: "1 · Region A",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(
			articles.nth(1).getByRole("button", {
				name: "2 · Region B",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "true");
	await expect.element(nameInput).toHaveValue("Unsaved B Draft");

	// Clicking re-registered A (whose hash is already #region-A) prompts and then selects A
	await articles
		.nth(0)
		.getByRole("button", {
			name: "1 · Region A",
			exact: true,
		})
		.click();
	const confirmDialog = page.getByRole("alertdialog");
	await expect.element(confirmDialog).toBeVisible();
	await confirmDialog
		.getByRole("button", { name: t("mediaSidebar.leave") })
		.click();
	await expect
		.element(
			articles.nth(0).getByRole("button", {
				name: "1 · Region A",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "true");
	await expect
		.element(
			articles.nth(1).getByRole("button", {
				name: "2 · Region B",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(sidebar.getByText("Region A", { exact: true }))
		.toBeVisible();
});

test("invalidates search caches even when follow-up listRegions fails after batchRegister write succeeds", async ({
	onTestFinished,
}) => {
	const { listRegions, queueRegionTags, queryClient } =
		await mountRegionInspectorHarness(onTestFinished);
	const searchKey = [...searchQueryKeys.all(), { kind: "ordinary" }] as const;
	const sourceKey = [
		...sourceMediaQueryKeys.forSource(SOURCE_ID),
		{ kind: "ordinary" },
	] as const;

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect.poll(() => listRegions.mock.calls.length).toBeGreaterThan(0);

	// Seed fresh caches after initial mount/read
	queryClient.setQueryData(searchKey, { pages: [] });
	queryClient.setQueryData(sourceKey, { pages: [] });
	expect(queryClient.getQueryState(searchKey)?.isInvalidated).toBe(false);
	expect(queryClient.getQueryState(sourceKey)?.isInvalidated).toBe(false);

	// Make the follow-up listRegions after queueRegionTags fail
	listRegions.mockRejectedValueOnce(new Error("Reload failed"));
	const articles = page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("article");
	await articles.nth(1).getByRole("checkbox").click();
	await page.getByRole("button", { name: t("regions.register") }).click();

	await expect.poll(() => queueRegionTags.mock.calls.length).toBe(1);
	await expect
		.element(page.getByRole("alert").first())
		.toHaveTextContent("Reload failed");
	expect(queryClient.getQueryState(searchKey)?.isInvalidated).toBe(true);
	expect(queryClient.getQueryState(sourceKey)?.isInvalidated).toBe(true);
});

test("preserves explicit #region-targetId when switching media during an in-flight mutation", async ({
	onTestFinished,
}) => {
	const MEDIA_2_ID = "01950000-0000-7000-8000-000000000020";
	const M2_FIRST_ID = "01950000-0000-7000-8000-000000000021";
	const M2_TARGET_ID = "01950000-0000-7000-8000-000000000022";
	const metadataStarted = Promise.withResolvers<void>();
	const releaseMetadata = Promise.withResolvers<void>();
	let holdFirstMetadata = true;

	const { switchMedia } = await mountRegionInspectorHarness(onTestFinished, {
		onChangeRegion: async (input, defaultImpl) => {
			if (input.action === "metadata" && holdFirstMetadata) {
				holdFirstMetadata = false;
				metadataStarted.resolve();
				await releaseMetadata.promise;
			}
			return defaultImpl(input);
		},
	});

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const sidebar = page.getByRole("complementary");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");

	// Start a favorite mutation on media 1 and keep it in flight
	await sidebar
		.getByRole("button", { name: t("mediaActivityControls.favorite") })
		.click();
	await metadataStarted.promise;

	// Switch to media 2 targeting its SECOND registered region while media 1 mutation is still pending
	await switchMedia(
		MEDIA_2_ID,
		[
			createRegion({
				id: M2_FIRST_ID,
				mediaId: MEDIA_2_ID,
				label: "Media 2 First",
				state: "registered",
				links: [],
			}),
			createRegion({
				id: M2_TARGET_ID,
				mediaId: MEDIA_2_ID,
				label: "Media 2 Target",
				state: "registered",
				box: { x: 0.54, y: 0.22, width: 0.34, height: 0.65 },
				links: [],
			}),
		],
		`region-${M2_TARGET_ID}`,
	);

	// Release media 1 mutation; deferred reload for media 2 must still select M2_TARGET_ID
	releaseMetadata.resolve();
	const articles = page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("article");
	await expect
		.element(
			articles.nth(1).getByRole("button", {
				name: "2 · Media 2 Target",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "true");
	await expect
		.element(
			articles.nth(0).getByRole("button", {
				name: "1 · Media 2 First",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(sidebar.getByText("Media 2 Target", { exact: true }))
		.toBeVisible();
});

test("keeps latest explicit region selection B when an earlier deferred #region-X request drains after a mutation", async ({
	onTestFinished,
}) => {
	const REGION_X_ID = "01950000-0000-7000-8000-000000000030";
	const metadataStarted = Promise.withResolvers<void>();
	const releaseMetadata = Promise.withResolvers<void>();
	let holdFirstMetadata = true;

	const { listRegions, router, getRegions } = await mountRegionInspectorHarness(
		onTestFinished,
		{
			initialHash: `#region-${REGION_ID}`,
			initialRegions: [
				createRegion({
					id: REGION_ID,
					label: "Region A",
					state: "registered",
				}),
				createRegion({
					id: REGION_2_ID,
					label: "Region B",
					state: "registered",
					box: { x: 0.54, y: 0.22, width: 0.34, height: 0.65 },
					score: 0.86,
					links: [],
				}),
			],
			onChangeRegion: async (input, defaultImpl) => {
				if (input.action === "metadata" && holdFirstMetadata) {
					holdFirstMetadata = false;
					metadataStarted.resolve();
					await releaseMetadata.promise;
				}
				return defaultImpl(input);
			},
		},
	);

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const sidebar = page.getByRole("complementary");
	const articles = page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("article");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect
		.element(sidebar.getByText("Region A", { exact: true }))
		.toBeVisible();

	// Start a metadata mutation on Region A and keep it in flight
	await sidebar
		.getByRole("button", { name: t("mediaActivityControls.favorite") })
		.click();
	await metadataStarted.promise;

	// Request unloaded #region-X while mutation is in flight -> stored in pendingReload
	await router.navigate({ to: "/", hash: `region-${REGION_X_ID}` });

	// Before mutation finishes, explicitly select already-loaded Region B
	await articles
		.nth(1)
		.getByRole("button", { name: "2 · Region B", exact: true })
		.click();
	await expect
		.element(sidebar.getByText("Region B", { exact: true }))
		.toBeVisible();

	// Ensure the deferred reload returns registered Region X sorted first
	const readsBeforeRelease = listRegions.mock.calls.length;
	listRegions.mockResolvedValueOnce([
		createRegion({
			id: REGION_X_ID,
			label: "Region X",
			state: "registered",
			box: { x: 0.1, y: 0.1, width: 0.2, height: 0.3 },
			links: [],
		}),
		...getRegions(),
	]);

	// Release mutation and wait for deferred reload to complete
	releaseMetadata.resolve();
	await expect
		.poll(() => listRegions.mock.calls.length)
		.toBeGreaterThan(readsBeforeRelease);

	// Latest explicit selection B must stay active (Region X must NOT overwrite it)
	await expect
		.element(
			articles.nth(0).getByRole("button", {
				name: "1 · Region X",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(
			articles.nth(2).getByRole("button", {
				name: "3 · Region B",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "true");
	await expect
		.element(sidebar.getByText("Region B", { exact: true }))
		.toBeVisible();
});

test("keeps latest explicit selection B when an earlier #region-X view response resolves later", async ({
	onTestFinished,
}) => {
	const REGION_X_ID = "01950000-0000-7000-8000-000000000031";
	const xViewStarted = Promise.withResolvers<void>();
	const releaseXView = Promise.withResolvers<void>();
	const regionX = createRegion({
		id: REGION_X_ID,
		label: "Region X",
		state: "registered",
		box: { x: 0.1, y: 0.1, width: 0.2, height: 0.3 },
		links: [],
	});
	const initialA = createRegion({
		id: REGION_ID,
		label: "Region A",
		state: "registered",
	});
	const initialB = createRegion({
		id: REGION_2_ID,
		label: "Region B",
		state: "registered",
		box: { x: 0.54, y: 0.22, width: 0.34, height: 0.65 },
		score: 0.86,
		links: [],
	});
	let xViewFinished = false;

	const { router, getRegions, setRegions } = await mountRegionInspectorHarness(
		onTestFinished,
		{
			initialHash: `#region-${REGION_ID}`,
			initialRegions: [initialA, initialB],
			onChangeRegion: async (input, defaultImpl) => {
				if (input.action === "view" && input.id === REGION_X_ID) {
					xViewStarted.resolve();
					await releaseXView.promise;
					xViewFinished = true;
				}
				return defaultImpl(input);
			},
		},
	);

	const regionsTab = page.getByRole("tab", {
		name: new RegExp(t("regions.title")),
	});
	const sidebar = page.getByRole("complementary");
	const articles = page
		.getByRole("region", { name: t("regions.previews") })
		.getByRole("article");
	await expect.element(regionsTab).toHaveAttribute("aria-selected", "true");
	await expect
		.element(sidebar.getByText("Region A", { exact: true }))
		.toBeVisible();

	// Add Region X on backend (unloaded on client) and navigate to #region-X -> pauses on X's view
	setRegions([regionX, ...getRegions()]);
	await router.navigate({ to: "/", hash: `region-${REGION_X_ID}` });
	await xViewStarted.promise;

	// While X's view response is still in flight, explicitly select loaded Region B
	await articles
		.nth(1)
		.getByRole("button", { name: "2 · Region B", exact: true })
		.click();
	await expect
		.element(sidebar.getByText("Region B", { exact: true }))
		.toBeVisible();

	// Release X's view response; Region X must NOT overwrite latest selection B
	releaseXView.resolve();
	await expect.poll(() => xViewFinished).toBe(true);
	await expect
		.element(
			articles.nth(0).getByRole("button", {
				name: "1 · Region X",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(
			articles.nth(2).getByRole("button", {
				name: "3 · Region B",
				exact: true,
			}),
		)
		.toHaveAttribute("aria-pressed", "true");
	await expect
		.element(sidebar.getByText("Region B", { exact: true }))
		.toBeVisible();
});
