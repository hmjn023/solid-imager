import "@solid-imager/core/ark-config";
import { seedPrimarySearch } from "./support/library";
import { mediaSearchResponseSchema } from "@solid-imager/core/media";
import {
	apiPathPattern,
	apiResponse,
	apiRequest,
	apiRequestInput,
	apiRequestMatches,
} from "./support/api";
import type { Page } from "./support/browser";
import {
	captureSearchSnapshotResponseSchema,
	defaultState,
	encodeSearchSession,
	getSearchConditionFromState,
} from "@solid-imager/core/search";
import { uuidSchema } from "@solid-imager/core/primitives";
import { type } from "arktype";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_FILE_NAME,
	E2E_SIMILAR_MEDIA_ID,
	E2E_SOURCE_ID,
	E2E_SOURCE_NAME,
	mediaPath,
	sourcePath,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";
import { selectManagerCategory } from "./support/manager-navigation";
import {
	selectSettingsCategory,
	settingsCategorySelect,
} from "./support/settings-navigation";

const mobileProjects = ["responsive-320", "responsive-390"];
const entityResponse = type({ id: uuidSchema });

test.beforeEach(({ browserHealth }) => {
	// Leaving a detail aborts its in-flight recommendation request.
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getRelated"),
		"net::ERR_ABORTED",
	);
});

test("theme cards accept clicks in their padding @390", async ({ page }) => {
	await page.goto("/config");
	await waitForAppHydration(page);
	await selectSettingsCategory(page, "画面表示");
	const dark = page.getByRole("radio", { name: /ダーク/ });
	await expect(dark).not.toBeChecked();
	await dark.locator("..").click({ position: { x: 5, y: 5 } });
	await expect(dark).toBeChecked();
});

test("edits linked IPs and characters without losing the selection across tabs @390", async ({
	browserHealth,
	page,
	client: request,
	testInfo,
}) => {
	// The RPC client may cancel the empty response body after reading the 200.
	browserHealth.allowRequestFailure(
		apiPathPattern("ips/addToMedia"),
		"net::ERR_ABORTED",
	);
	const ipName = `Relation fixture IP ${testInfo.project.name}`;
	const characterName = `Relation fixture character ${testInfo.project.name}`;
	const ipResponse = await apiRequest(request, "ips/create", { name: ipName });
	expect(ipResponse.ok()).toBe(true);
	const ipId = entityResponse.assert(await ipResponse.json()).id;
	let characterId: string | undefined;
	try {
		const characterResponse = await apiRequest(request, "characters/create", {
			name: characterName,
			ipIds: [ipId],
		});
		expect(characterResponse.ok()).toBe(true);
		characterId = entityResponse.assert(await characterResponse.json()).id;

		await page.goto(mediaPath());
		await waitForAppHydration(page);
		const relationHeader = page
			.getByRole("heading", { name: "関連付け", exact: true })
			.locator("..");
		const edit = relationHeader.getByRole("button", {
			name: "編集",
			exact: true,
		});
		await edit.click();
		const dialog = page.getByRole("dialog", { name: "関連付けを編集" });
		await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
		await expect(edit).toBeFocused();
		await edit.click();
		const ipTab = dialog.getByRole("tab", { name: /^IP/ });
		const characterTab = dialog.getByRole("tab", { name: /^キャラクター/ });
		await expect(ipTab).toHaveAttribute("aria-selected", "true");
		const ipSearch = dialog.getByRole("searchbox", { name: "IPを検索" });
		if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
			await expect(ipSearch).not.toBeFocused();
		} else {
			await expect(ipSearch).toBeFocused();
		}
		const draftName = "New relation draft";
		await ipSearch.fill(draftName);
		await dialog
			.getByRole("button", { name: `「${draftName}」を新規項目として選択` })
			.click();
		await expect(
			dialog.getByText(`${draftName}（新規）`, { exact: true }),
		).toBeVisible();
		await dialog
			.getByRole("button", { name: `「${draftName}」を選択から外す` })
			.click();
		await characterTab.click();
		const search = dialog.getByRole("searchbox", {
			name: "キャラクターを検索",
		});
		await search.fill(ipName);
		const character = dialog.getByRole("checkbox", {
			name: new RegExp(characterName),
		});
		await expect(character).toBeVisible();
		const row = dialog.getByRole("listitem").filter({
			has: page.getByRole("checkbox", { name: new RegExp(characterName) }),
		});
		await row.click({ position: { x: 4, y: 5 } });
		await expect(character).toBeChecked();
		await character.uncheck();
		await dialog.getByText(characterName, { exact: true }).click();
		await expect(character).toBeChecked();
		await search.fill("no matching relation");
		await expect(
			dialog.getByRole("button", {
				name: `「${characterName}」を選択から外す`,
			}),
		).toBeVisible();
		await ipTab.click();
		await expect(
			dialog.getByRole("checkbox", { name: ipName, exact: true }),
		).toBeChecked();
		await characterTab.click();
		await expect(search).toHaveValue("no matching relation");

		await page.keyboard.press("Escape");
		const discard = page.getByRole("alertdialog", {
			name: "変更を破棄しますか？",
		});
		await expect(discard).toBeVisible();
		await discard.getByRole("button", { name: "編集を続ける" }).click();
		await expect(discard).toBeHidden();
		await expect(search).toHaveValue("no matching relation");
		const save = dialog.getByRole("button", { name: "変更を保存" });
		const saveButton = await save.boundingBox();
		expect(saveButton?.y).toBeGreaterThanOrEqual(0);
		expect(
			(saveButton?.y ?? 0) + (saveButton?.height ?? 0),
		).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
		await expectNoHorizontalOverflow(page);
		const saved = Promise.all(
			["ips", "characters"].map((group) =>
				page.waitForResponse(
					(response) =>
						apiResponse(`${group}/addToMedia`)(response) && response.ok(),
				),
			),
		);
		await save.click();
		await saved;
		await expect(dialog).toBeHidden();

		const relations = relationHeader.locator("..");
		await expect(
			relations.getByText(characterName, { exact: true }),
		).toBeVisible();
		await expect(relations.getByText(ipName, { exact: true })).toBeVisible();
		await page.reload();
		await waitForAppHydration(page);
		await edit.click();
		await expect(
			dialog.getByRole("button", { name: `「${ipName}」を選択から外す` }),
		).toBeVisible();
		await dialog
			.getByRole("button", { name: `「${ipName}」を選択から外す` })
			.click();
		await expect(dialog.getByRole("heading", { name: "選択中" })).toBeFocused();
		await page.keyboard.press("Escape");
		await discard.getByRole("button", { name: "破棄", exact: true }).click();
		await expect(dialog).toBeHidden();
		await expect(edit).toBeFocused();
		await expect(relations.getByText(ipName, { exact: true })).toBeVisible();
	} finally {
		if (characterId) {
			const response = await apiRequest(request, "characters/delete", {
				id: characterId,
			});
			expect(response.ok()).toBe(true);
		}
		const response = await apiRequest(request, "ips/delete", { id: ipId });
		expect(response.ok()).toBe(true);
	}
});

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth -
			document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(1);
}

async function sampleImagePixel(
	page: Page,
	accessibleName: string,
): Promise<number[]> {
	const image = page.locator(
		`img.object-contain[alt=${JSON.stringify(accessibleName)}]`,
	);
	await expect(image).toHaveAccessibleName(accessibleName);
	await expect(image).toBeVisible();
	return image.evaluate((element) => {
		if (!(element instanceof HTMLImageElement)) {
			throw new Error("Expected an image element");
		}
		const canvas = document.createElement("canvas");
		canvas.width = element.naturalWidth;
		canvas.height = element.naturalHeight;
		const context = canvas.getContext("2d");
		if (!context) {
			throw new Error("Failed to create a 2D canvas context");
		}
		context.drawImage(element, 0, 0);
		return [...context.getImageData(128, 64, 1, 1).data];
	});
}

async function openMediaDetail(
	page: Page,
	mediaId: string,
	returnPath: string,
): Promise<void> {
	const media = page.locator(`[data-media-id="${mediaId}"]`);
	const detailPath = mediaPath(mediaId);
	await media.click();
	await expect
		.poll(() => [returnPath, detailPath].includes(new URL(page.url()).pathname))
		.toBe(true);
	if (new URL(page.url()).pathname === returnPath) {
		await expect(media).toHaveAttribute("aria-current", "true");
		await media.dblclick();
	}
	await expect(page).toHaveURL(detailPath);
}

test("originals and details support private revalidation", async ({
	client: request,
}) => {
	const location = { sourceId: E2E_SOURCE_ID, mediaId: E2E_PRIMARY_MEDIA_ID };
	const detailsUrl = `/api/sources/${location.sourceId}/media/${location.mediaId}/details`;
	const details = await request.get(detailsUrl);
	await expect(details).toBeOK();
	expect(details.headers()["cache-control"]).toBe("private, no-cache");
	expect(
		(
			await request.get(detailsUrl, {
				headers: { "If-None-Match": details.headers().etag },
			})
		).status(),
	).toBe(304);

	const { modifiedAt } = await details.json();
	const originalUrl = `/api/sources/${location.sourceId}/media/${location.mediaId}/content`;
	const original = await request.get(
		originalUrl + `?t=${Date.parse(modifiedAt)}`,
	);
	await expect(original).toBeOK();
	expect(original.headers()["cache-control"]).toBe("private, no-cache");
	const etag = original.headers().etag;
	expect(etag).toBeTruthy();
	const revalidated = await request.get(originalUrl, {
		headers: { "If-None-Match": etag },
	});
	expect(revalidated.status()).toBe(304);
	expect(await revalidated.body()).toHaveLength(0);
	const partial = await request.get(originalUrl, {
		headers: { Range: "bytes=0-7", "If-Range": etag },
	});
	expect(partial.status()).toBe(206);
	expect(await partial.body()).toEqual((await original.body()).subarray(0, 8));
	const head = await request.head(originalUrl, {
		headers: { "If-None-Match": etag },
	});
	expect(head.status()).toBe(304);
});

test("shows the fallback while the selected original is pending and reuses its request @desktop-only", async ({
	page,
}) => {
	const release = Promise.withResolvers<void>();
	let requests = 0;
	await page.route(
		(url) => url.pathname.endsWith(`/${E2E_PRIMARY_MEDIA_ID}/content`),
		async (route) => {
			requests++;
			await release.promise;
			await route.continue();
		},
	);
	const viewer = page.locator("[data-media-viewer]");
	const fallback = viewer.locator('img[aria-hidden="true"]');
	await page.goto(sourcePath());
	await waitForAppHydration(page);
	try {
		await openMediaDetail(page, E2E_PRIMARY_MEDIA_ID, sourcePath());
		await expect(fallback).toBeVisible();
		await expect
			.poll(() =>
				fallback.evaluate(
					(el) => el instanceof HTMLImageElement && el.naturalWidth > 0,
				),
			)
			.toBe(true);
		expect(requests).toBe(1);
	} finally {
		release.resolve();
	}
	await expect(fallback).toHaveCount(0);
	await expect(
		viewer.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();
	expect(requests).toBe(1);
});

test("media detail follows the second thumbnail after returning to the list", async ({
	page,
}) => {
	await page.goto(sourcePath());
	await waitForAppHydration(page);

	// The preview can render before the sidebar has loaded the first image's projects.
	await Promise.all([
		page.waitForEvent(
			"requestfinished",
			apiRequestMatches("projects/listForMedia"),
		),
		openMediaDetail(page, E2E_PRIMARY_MEDIA_ID, sourcePath()),
	]);
	await expect(
		page.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();
	const primaryPixel = await sampleImagePixel(page, E2E_PRIMARY_FILE_NAME);

	await page.goBack();
	await expect.poll(() => new URL(page.url()).pathname).toBe(sourcePath());
	await openMediaDetail(page, E2E_SIMILAR_MEDIA_ID, sourcePath());
	await expect(
		page.getByRole("img", { name: E2E_SIMILAR_FILE_NAME, exact: true }),
	).toBeVisible();
	const similarPixel = await sampleImagePixel(page, E2E_SIMILAR_FILE_NAME);
	expect(similarPixel).not.toEqual(primaryPixel);
});

test("image navigation keeps the viewer and source event stream across records", async ({
	page,
	client: request,
}) => {
	const sortedState = {
		...defaultState,
		sortBy: "name" as const,
		sortOrder: "asc" as const,
	};
	const response = await apiRequest(request, "media/search", {
		params: {
			sort: sortedState.sortBy,
			order: sortedState.sortOrder,
			limit: 3,
		},
	});
	const [, first, second] = mediaSearchResponseSchema.assert(
		await response.json(),
	).media;
	expect(first).toBeDefined();
	expect(second).toBeDefined();
	const snapshot = await apiRequest(request, "searchSnapshots/capture", {
		state: sortedState,
	});
	const { id } = captureSearchSnapshotResponseSchema.assert(
		await snapshot.json(),
	);
	const nextDetail = Promise.withResolvers<void>();
	await page.route(
		(url) =>
			apiPathPattern("media/getDetails").test(url.pathname) &&
			url.pathname.endsWith(`/${second.id}/details`),
		async (route) => {
			await nextDetail.promise;
			await route.continue();
		},
	);
	let sourceStreams = 0;
	const visits: string[] = [];
	const loadedProjects = new Set<string>();
	const projectsPath = apiPathPattern("projects/listForMedia");
	page.on("requestfinished", (request) => {
		const match = projectsPath.exec(new URL(request.url()).pathname);
		if (match?.groups?.mediaId) loadedProjects.add(match.groups.mediaId);
	});
	// Wait for the sidebar before leaving each record so its request isn't
	// cancelled by navigation. The blocked detail still tests rapid key input.
	const expectVisit = async (mediaId: string) => {
		await expect
			.poll(() => visits.filter((path) => path.includes(mediaId)))
			.toHaveLength(1);
		await expect.poll(() => loadedProjects.has(mediaId)).toBe(true);
	};
	page.on("request", (request) => {
		const pathname = new URL(request.url()).pathname;
		if (apiPathPattern("media/recordView").test(pathname))
			visits.push(pathname);
		if (pathname === `/api/sources/${E2E_SOURCE_ID}/events`) sourceStreams++;
	});
	await page.goto(`/search?search=${id}`);
	await waitForAppHydration(page);
	await openMediaDetail(page, first.id, "/search");
	await expect(
		page.getByRole("heading", { name: first.fileName, exact: true }),
	).toBeVisible();
	const viewer = page.locator("[data-media-viewer]");
	const initialView = await viewer.evaluateHandle((element) => element);
	expect(initialView).not.toBeNull();
	await expect.poll(() => sourceStreams).toBe(1);
	await expectVisit(first.id);
	const description = page
		.getByRole("heading", { name: "説明", exact: true })
		.locator("..");
	await description.getByRole("button", { name: "編集", exact: true }).click();
	await expect(
		page.getByRole("textbox", { name: "説明", exact: true }),
	).toBeVisible();
	try {
		await page.keyboard.press("ArrowRight");
		await expect(page).toHaveURL(mediaPath(second.id));
		await expect(viewer.locator("img")).toHaveAttribute("alt", first.fileName);
		await expect(page.locator("[inert] [data-media-viewer]")).toBeVisible();
		await page.keyboard.press("ArrowLeft");
		// Give any unintended navigation an opportunity to commit while the next detail is blocked.
		await expect
			.poll(async () => {
				await page.evaluate(
					() => new Promise((resolve) => requestAnimationFrame(resolve)),
				);
				return new URL(page.url()).pathname;
			})
			.toBe(mediaPath(second.id));
	} finally {
		nextDetail.resolve();
	}
	await expect(
		page.getByRole("heading", { name: second.fileName, exact: true }),
	).toBeVisible();
	await expect(
		viewer.getByRole("img", { name: second.fileName, exact: true }),
	).toBeVisible();
	expect(
		await viewer.evaluate(
			(element, original) => element === original,
			initialView,
		),
	).toBe(true);
	await expectVisit(second.id);
	await expect(
		page.getByRole("textbox", { name: "説明", exact: true }),
	).toHaveCount(0);
	await page.keyboard.press("ArrowLeft");
	await expect(page).toHaveURL(mediaPath(first.id));
	await expect(
		viewer.getByRole("img", { name: first.fileName, exact: true }),
	).toBeVisible();
	expect(sourceStreams).toBe(1);
});

test("source intent prefetch uses saved filters and revalidates on entry @desktop-only", async ({
	page,
}) => {
	const state = { ...defaultState, searchQuery: E2E_PRIMARY_FILE_NAME };
	await page.addInitScript(
		({ key, value }) => sessionStorage.setItem(key, value),
		{
			key: `solid-imager:search-state:current-${E2E_SOURCE_ID}`,
			value: encodeSearchSession(state),
		},
	);
	await page.goto("/manager");
	await waitForAppHydration(page);
	const sourceLink = page.getByRole("link", {
		name: new RegExp(E2E_SOURCE_NAME),
	});
	const matchesSourceSearch = (
		response: import("./support/browser").Response,
	) =>
		apiResponse("media/search")(response) &&
		apiRequestInput(response.request(), "media/search").sourceId ===
			E2E_SOURCE_ID;
	const prefetched = page.waitForResponse(matchesSourceSearch);
	await sourceLink.hover();
	const warmed = await prefetched;
	const { params } = apiRequestInput<{ params: { condition: object } }>(
		warmed.request(),
		"media/search",
	);
	expect(params.condition).toEqual(getSearchConditionFromState(state));

	const revalidated = page.waitForResponse(matchesSourceSearch);
	await sourceLink.click();
	await expect(page).toHaveURL((url) => url.pathname === sourcePath());
	await revalidated;
	await expect(
		page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
	).toBeVisible();
	await expect(
		page.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`),
	).toHaveCount(0);
});

test("a source change invalidates an inactive prefetched detail @desktop-only", async ({
	page,
	browserHealth,
	client: request,
}) => {
	// Leaving the detail can cancel its speculative reads for neighboring items.
	for (const operation of ["media/getDetails", "media/getContent"]) {
		const neighborRequest = new RegExp(
			`^(?!.*/${E2E_PRIMARY_MEDIA_ID}/).*${apiPathPattern(operation).source}`,
		);
		browserHealth.allowRequestFailure(neighborRequest, "net::ERR_ABORTED");
	}
	const location = { sourceId: E2E_SOURCE_ID, mediaId: E2E_PRIMARY_MEDIA_ID };
	const description = "Updated after the detail was prefetched";
	const getDetails = apiResponse("media/getDetails");
	const original = await apiRequest(request, "media/getDetails", location);
	await expect(original).toBeOK();
	const { description: previousDescription, modifiedAt } =
		await original.json();
	// A single result avoids confusing an idle page-two prefetch with the
	// refresh triggered by the source event under test.
	const captured = await apiRequest(request, "searchSnapshots/capture", {
		state: { ...defaultState, searchQuery: E2E_PRIMARY_FILE_NAME },
	});
	await expect(captured).toBeOK();
	const { id } = captureSearchSnapshotResponseSchema.assert(
		await captured.json(),
	);
	await page.goto(`/search?search=${id}`);
	await waitForAppHydration(page);
	const tile = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
	const prefetched = page.waitForResponse(
		(response) =>
			getDetails(response) &&
			new URL(response.url()).pathname.endsWith(
				`/${E2E_PRIMARY_MEDIA_ID}/details`,
			),
	);
	await tile.hover();
	expect((await prefetched).ok()).toBe(true);
	try {
		const refreshed = page.waitForResponse(apiResponse("media/search"));
		const updated = await apiRequest(request, "media/update", {
			...location,
			data: { description },
		});
		await expect(updated).toBeOK();
		expect((await updated.json()).modifiedAt).toBe(modifiedAt);
		expect(await (await refreshed).finished()).toBeNull();
		await openMediaDetail(page, E2E_PRIMARY_MEDIA_ID, "/search");
		await expect(page.getByText(description, { exact: true })).toBeVisible();
	} finally {
		await page.goto("about:blank");
		await expect(
			await apiRequest(request, "media/update", {
				...location,
				data: { description: previousDescription },
			}),
		).toBeOK();
	}
});

test("media detail follows the second search result after returning to search", async ({
	page,
}) => {
	await page.goto("/search");
	await waitForAppHydration(page);
	await expect(
		page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
	).toBeVisible();

	await openMediaDetail(page, E2E_PRIMARY_MEDIA_ID, "/search");
	const primaryPixel = await sampleImagePixel(page, E2E_PRIMARY_FILE_NAME);

	await page.goBack();
	await expect.poll(() => new URL(page.url()).pathname).toBe("/search");
	await openMediaDetail(page, E2E_SIMILAR_MEDIA_ID, "/search");
	const similarPixel = await sampleImagePixel(page, E2E_SIMILAR_FILE_NAME);
	expect(similarPixel).not.toEqual(primaryPixel);
});

test("media detail returns to its saved collection URL after direct navigation @desktop-only", async ({
	page,
	client: request,
}) => {
	const captured = await apiRequest(request, "searchSnapshots/capture", {
		state: { ...defaultState, searchQuery: E2E_PRIMARY_FILE_NAME },
	});
	await expect(captured).toBeOK();
	const { id } = captureSearchSnapshotResponseSchema.assert(
		await captured.json(),
	);
	await page.goto(mediaPath(E2E_PRIMARY_MEDIA_ID));
	await waitForAppHydration(page);
	const savedReturnPath = `/search?search=${id}#results`;
	await page.evaluate((returnPath) => {
		sessionStorage.setItem("solid-imager:media-return", returnPath);
	}, savedReturnPath);

	await page.getByRole("button", { name: "一覧に戻る", exact: true }).click();
	await expect
		.poll(() => {
			const url = new URL(page.url());
			return `${url.pathname}${url.search}${url.hash}`;
		})
		.toBe(savedReturnPath);
	await expect(
		page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
	).toBeVisible();
	await expect(
		page.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`),
	).toHaveCount(0);
});

test("media detail list back does not re-enter detail on browser back @desktop-only", async ({
	page,
}) => {
	await seedPrimarySearch(page);
	await page.goto("/about");
	await waitForAppHydration(page);
	await page.getByRole("link", { name: "ライブラリ", exact: true }).click();
	await waitForAppHydration(page);
	const tile = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
	await expect(tile).toBeVisible();

	await openMediaDetail(page, E2E_PRIMARY_MEDIA_ID, "/search");
	await page.getByRole("button", { name: "一覧に戻る", exact: true }).click();
	await expect.poll(() => new URL(page.url()).pathname).toBe("/search");
	await expect(tile).toBeVisible();

	await page.goBack();
	await expect.poll(() => new URL(page.url()).pathname).toBe("/about");
	await expect(
		page.getByRole("button", { name: "一覧に戻る", exact: true }),
	).toHaveCount(0);
});

test("media detail, manager, and settings remain usable on narrow screens @320 @768", async ({
	page,
	testInfo,
}) => {
	if (testInfo.project.name === "responsive-768") {
		await page.setViewportSize({ width: 940, height: 1036 });
	}
	await page.goto(mediaPath());
	await expect(
		page.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();
	await waitForAppHydration(page);
	await expect(
		page.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();
	if (testInfo.project.name === "responsive-desktop") {
		// Check the final layout after hydration and the first resize observation.
		await expect
			.poll(() =>
				page.evaluate(
					() => document.documentElement.scrollHeight - window.innerHeight,
				),
			)
			.toBeLessThanOrEqual(1);
		const viewer = page.locator("[data-media-viewer]");
		const image = page.getByRole("img", {
			name: E2E_PRIMARY_FILE_NAME,
			exact: true,
		});
		const viewerState = await Promise.all([
			viewer.evaluate((element) => element.clientHeight),
			image.evaluate((element) => element.clientHeight),
		]);
		expect(viewerState[1]).toBeGreaterThan(0);
		expect(viewerState[1]).toBeLessThanOrEqual(viewerState[0]);
	}
	if (testInfo.project.name === "responsive-768") {
		const viewer = page.locator("[data-media-viewer]");
		const image = page.getByRole("img", {
			name: E2E_PRIMARY_FILE_NAME,
			exact: true,
		});
		const viewerBox = await viewer.boundingBox();
		const imageBox = await image.boundingBox();
		expect(viewerBox).not.toBeNull();
		expect(imageBox).not.toBeNull();
		expect(viewerBox?.width ?? 0).toBeGreaterThanOrEqual(640);
		expect(imageBox?.width ?? 0).toBeGreaterThanOrEqual(640);
	}
	const detailsHeading = page.getByRole("heading", {
		name: "ファイル情報",
		exact: true,
	});
	await detailsHeading.scrollIntoViewIfNeeded();
	await expect(detailsHeading).toBeInViewport();
	await expectNoHorizontalOverflow(page);

	await page.goto("/manager");
	await expect(
		page.getByRole("heading", { name: "管理", exact: true }),
	).toBeVisible();
	await waitForAppHydration(page);
	await expectNoHorizontalOverflow(page);

	const projectName = `Responsive project ${testInfo.project.name}`;
	await page
		.getByRole("button", { name: "プロジェクトを新規作成", exact: true })
		.click();
	const projectDialog = page.getByRole("dialog", {
		name: "プロジェクトを作成",
		exact: true,
	});
	await expect(projectDialog).toBeVisible();
	await expect(
		projectDialog.getByRole("heading", {
			name: "プロジェクトを作成",
			exact: true,
		}),
	).toBeVisible();
	await projectDialog.getByLabel("名前", { exact: true }).fill(projectName);
	await projectDialog
		.getByRole("button", { name: "保存", exact: true })
		.click();
	await expect(projectDialog).toBeHidden();
	const projectRow = page.getByRole("button", {
		name: projectName,
		exact: true,
	});
	await expect(projectRow).toBeVisible();
	const projectMenu = page.getByRole("button", {
		name: projectName + "の操作",
		exact: true,
	});
	await projectMenu.click();

	await page
		.getByRole("menuitem", { name: "メディアを追加", exact: true })
		.click();
	await expect(page).toHaveURL(/\/search(?:\?|$)/);
	const mediaTiles = page.locator("[data-media-id]");
	await mediaTiles.first().click();
	await mediaTiles.nth(1).click();
	const addSelected = page.getByRole("button", {
		name: "2件を追加",
		exact: true,
	});
	await expect(addSelected).toBeInViewport();
	await expectNoHorizontalOverflow(page);
	const filter = page.getByRole("combobox", {
		name: "メディアを検索",
		exact: true,
	});
	await filter.fill("no-match-for-bulk-selection");
	await filter.press("Enter");
	await expect(mediaTiles.first()).toBeHidden();
	await addSelected.click();
	await expect(page).toHaveURL(/\/manager$/);

	await projectMenu.click();
	const unlink = page.getByRole("menuitem", {
		name: "関連付けを外す",
		exact: true,
	});
	await unlink.click();
	await expect(page).toHaveURL(/\/search\?search=/);
	await expect(mediaTiles).toHaveCount(2);
	await mediaTiles.first().click();
	await mediaTiles.nth(1).click();
	await page.getByRole("button", { name: "2件から解除", exact: true }).click();
	await expect(page).toHaveURL(/\/manager$/);
	await projectMenu.click();
	await expect(unlink).toBeDisabled();
	await page.keyboard.press("Escape");
	await projectRow.click();
	const editDialog = page.getByRole("dialog", {
		name: "プロジェクトを編集",
		exact: true,
	});
	await expect(editDialog).toBeVisible();
	await expect(editDialog.getByLabel("名前", { exact: true })).toBeInViewport();
	await page.keyboard.press("Escape");
	await expect(editDialog).toBeHidden();

	await selectManagerCategory(page, "一括タグ付け");
	if (testInfo.project.name !== "responsive-desktop") {
		const currentCategory = page
			.getByRole("navigation", { name: "管理カテゴリ" })
			.getByRole("button", { name: /^一括タグ付け(?: |$)/ });
		await expect(currentCategory).toHaveAttribute("aria-current", "page");
		await expect(currentCategory).toBeInViewport();
	}
	await expect(
		page.getByRole("heading", { name: "一括タグ付け", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "対象を確認", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "タグ付けを開始", exact: true }),
	).toBeVisible();
	await expectNoHorizontalOverflow(page);

	await page.goto("/config");
	await expect(
		page.getByRole("heading", { name: "設定", exact: true }),
	).toBeVisible();
	await waitForAppHydration(page);
	const saveButton = page.getByRole("button", {
		name: "変更を保存",
		exact: true,
	});
	await selectSettingsCategory(page, "ジョブ");
	const concurrencyInput = page.getByLabel("同時実行数", { exact: true });
	// config-fields.spec.ts covers validation and persistence. Here a draft
	// must survive switching categories at each breakpoint.
	await concurrencyInput.fill("3");
	await expect(saveButton).toBeEnabled();

	const compactCategory = settingsCategorySelect(page);
	if (await compactCategory.isVisible()) {
		await expect(compactCategory).toHaveText("ジョブ");
		await compactCategory.press("ArrowDown");
		await expect(
			page.getByRole("option", { name: "ログ", exact: true }),
		).toBeVisible();
		await page.keyboard.press("End");
		await page.keyboard.press("Enter");
		await expect(compactCategory).toHaveText("ログ");
		await expect(compactCategory).toBeFocused();
		await expect(
			page.getByRole("group", { name: "ログ", exact: true }),
		).toBeVisible();
	}

	await selectSettingsCategory(page, "ストレージ");
	const thumbnailDirectory = page.getByLabel("サムネイル保存先", {
		exact: true,
	});
	await expect(thumbnailDirectory).toBeVisible();
	await expectNoHorizontalOverflow(page);

	if (mobileProjects.includes(testInfo.project.name)) {
		const fontSize = await thumbnailDirectory.evaluate((input) =>
			Number.parseFloat(getComputedStyle(input).fontSize),
		);
		expect(fontSize).toBeGreaterThanOrEqual(16);

		await selectSettingsCategory(page, "メディア");
		await page.getByLabel("除外タグ", { exact: true }).scrollIntoViewIfNeeded();
		await expect(
			page.getByRole("button", { name: "変更を保存", exact: true }),
		).toBeInViewport();
	}
	await selectSettingsCategory(page, "ジョブ");
	await expect(concurrencyInput).toHaveValue("3");
	await expect(saveButton).toBeEnabled();
});

test("keeps the mobile settings category selector reachable after scrolling @mobile-only", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 500 });
	await page.goto("/config");
	await waitForAppHydration(page);
	await selectSettingsCategory(page, "AI");
	const selector = page.getByRole("tablist", { name: "設定カテゴリ" });
	const scrollArea = page.locator("[data-management-scroll]");
	await expect(selector).toBeInViewport();
	await scrollArea.evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	expect(
		await scrollArea.evaluate((element) => element.scrollTop),
	).toBeGreaterThan(100);
	await expect(selector).toBeInViewport();
	await selectSettingsCategory(page, "ストレージ");
	await expect(
		page.getByRole("group", { name: "ストレージ", exact: true }),
	).toBeVisible();
});
