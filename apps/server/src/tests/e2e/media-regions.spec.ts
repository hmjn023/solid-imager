import { apiPathPattern, apiRequest, apiRequestMatches } from "./support/api";
import { E2E_PRIMARY_MEDIA_ID, mediaPath } from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

test("manual region persists without running detection and can be rendered", async ({
	page,
	browserHealth,
}) => {
	// Changing tabs and reloading can cancel the current region's status check.
	browserHealth.allowRequestFailure(
		apiPathPattern("ai/regionSimilarityStatus"),
		"net::ERR_ABORTED",
	);
	let views = 0;
	let renders = 0;
	const requests: string[] = [];
	page.on("request", (req) => {
		if (
			req.url().endsWith("/regions/changeRegion") &&
			req.postDataJSON()?.action === "view"
		)
			views++;
		if (req.url().endsWith("/regions/renderRegion")) renders++;
		if (req.url().includes("/character-crops")) requests.push(req.url());
	});
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	const regionsTab = page.getByRole("tab", { name: /人物領域/ });
	const mediaTab = page.getByRole("tab", { name: "メディア", exact: true });
	const open = async () => {
		await page
			.getByRole("button", { name: "その他の操作", exact: true })
			.first()
			.click();
		await page
			.getByRole("menuitem", { name: "キャラクターを検出・切り抜き" })
			.click();
	};
	await open();
	await expect(regionsTab).toHaveAttribute("aria-selected", "true");
	const initialSize = page.viewportSize();
	for (const width of [390, 768, 1280]) {
		await page.setViewportSize({ width, height: 844 });
		const detect = page.getByRole("button", {
			name: "人物を検出",
			exact: true,
		});
		await expect(detect).toBeVisible();
		for (const name of ["背景を透過", "除外を表示"]) {
			const checkbox = page.getByRole("checkbox", { name });
			await expect(checkbox).toBeVisible();
			const control = await checkbox.boundingBox();
			const label = await page.getByText(name, { exact: true }).boundingBox();
			if (!control || !label) throw new Error("Missing checkbox");
			expect(label.x).toBeGreaterThanOrEqual(control.x + control.width + 4);
		}
	}
	if (initialSize) await page.setViewportSize(initialSize);
	await page.getByRole("button", { name: "手動で追加" }).click();
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(page.getByText(/登録済み/).first()).toBeVisible();
	await page.getByText("Gemma2抽出", { exact: true }).click();
	await expect(
		page.getByRole("checkbox", { name: "Gemma2抽出" }),
	).toBeChecked();
	await page.reload();
	await waitForAppHydration(page);
	await open();
	await expect(page.getByRole("button", { name: "プレビュー" })).toHaveCount(0);
	await expect(
		page.getByRole("checkbox", { name: "Gemma2抽出" }),
	).toBeChecked();
	await expect(
		page.getByRole("checkbox", { name: "CCIP抽出" }),
	).not.toBeChecked();
	await expect(
		page.getByRole("link", { name: "切り抜きをダウンロード" }).first(),
	).toBeVisible();
	await mediaTab.click();
	const viewer = page.locator("[data-media-viewer]");
	const outlines = viewer.getByRole("button", { name: "領域枠を表示" });
	await outlines.click();
	const box = viewer.locator("[data-viewer-region]").first();
	const bounds = await box.boundingBox();
	const image = await viewer
		.locator("img")
		.first()
		.evaluate((img: HTMLImageElement) => {
			const rect = img.getBoundingClientRect();
			return Math.min(
				rect.width,
				(rect.height * img.naturalWidth) / img.naturalHeight,
			);
		});
	expect(bounds?.width).toBeCloseTo(image * 0.6, 0);
	await viewer
		.getByRole("button", { name: /画像ビューアーを開く/ })
		.press("Enter");
	const zoomDialog = page.getByRole("dialog");
	const zoomedBox = zoomDialog.locator("[data-viewer-region]").first();
	await expect(zoomedBox).toBeVisible();
	await zoomDialog.evaluate(async (el) => {
		await Promise.allSettled(
			el.getAnimations().map((animation) => animation.finished),
		);
	});
	const initialBox = await zoomedBox.boundingBox();
	if (!initialBox) throw new Error("Missing enlarged region");
	await zoomDialog.getByRole("button", { name: "拡大", exact: true }).click();
	await expect
		.poll(async () => (await zoomedBox.boundingBox())?.width)
		.toBeCloseTo(initialBox.width * 1.25, 0);
	await page.keyboard.press("Escape");
	await box.getByRole("button").click();
	await expect(page).toHaveURL(/#region-/);
	const regionUrl = page.url();
	await expect(regionsTab).toHaveAttribute("aria-selected", "true");
	await mediaTab.click();
	await expect(outlines).toHaveAttribute("aria-pressed", "false");
	await page.setViewportSize({ width: 390, height: 844 });
	await regionsTab.click();
	await page
		.getByRole("button", { name: /1 · 登録済み/ })
		.first()
		.click();
	const nameHeading = page.getByRole("heading", { name: "名前", exact: true });
	const sidebar = page.getByRole("complementary");
	const editName = () =>
		sidebar.getByRole("button", { name: "編集", exact: true }).first();
	const name = sidebar.getByRole("textbox", { name: "名前", exact: true });
	// The first region is already active. Clicking it preserves the tab fragment.
	await expect(page).toHaveURL(/#regions$/);
	await expect(page.locator("img[src^='data:image/']").first()).toBeVisible();
	const beforeSave = renders;
	await editName().click();
	await name.fill("Mina");
	await mediaTab.click();
	const dialog = page.getByRole("alertdialog");
	await dialog.getByRole("button", { name: "この画面に留まる" }).click();
	await expect(name).toHaveValue("Mina");
	await sidebar.getByRole("button", { name: "保存", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "1 · Mina", exact: true }),
	).toBeVisible();
	expect(renders).toBe(beforeSave);
	const previousViews = views;
	await page.goto("about:blank");
	await page.goto(regionUrl);
	await waitForAppHydration(page);
	await expect(nameHeading).toBeVisible();
	await expect(sidebar.getByText("Mina", { exact: true })).toBeVisible();
	await expect.poll(() => views).toBe(previousViews + 1);
	await page.reload();
	await waitForAppHydration(page);
	await expect(nameHeading).toBeVisible();
	await expect(sidebar.getByText("Mina", { exact: true })).toBeVisible();
	await expect.poll(() => views).toBe(previousViews + 2);
	const inspectorCrop = page
		.getByRole("img", { name: "Mina", exact: true })
		.first();
	await expect(inspectorCrop).toBeVisible();
	const originalWidth = await inspectorCrop.evaluate(
		(el: HTMLImageElement) => el.naturalWidth,
	);
	expect(originalWidth).toBeGreaterThan(0);
	await page
		.getByRole("region", { name: "領域とプレビュー" })
		.getByRole("button", { name: "編集", exact: true })
		.first()
		.click();
	const width = page.getByRole("spinbutton", { name: "幅 (%)" });
	for (const value of ["150", "150", ""]) {
		await width.fill(value);
		await width.blur();
		await expect(width).toHaveValue("100");
	}
	await width.fill("30");
	await width.blur();
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(
		page
			.getByRole("region", { name: "領域とプレビュー" })
			.getByRole("button", { name: "編集", exact: true })
			.first(),
	).toBeVisible();
	await expect
		.poll(() =>
			inspectorCrop.evaluate((el: HTMLImageElement) => el.naturalWidth),
		)
		.toBe(Math.round(originalWidth / 2));
	await expect(sidebar.getByText("Mina", { exact: true })).toBeVisible();
	await editName().click();
	await name.fill("Mina draft");
	await mediaTab.click();
	await dialog.getByRole("button", { name: "移動", exact: true }).click();
	await expect(nameHeading).toHaveCount(0);
	await regionsTab.click();
	await page.getByRole("button", { name: "1 · Mina", exact: true }).click();
	await expect(sidebar.getByText("Mina", { exact: true })).toBeVisible();
	expect(requests).toEqual([]);

	// A repeated run shares the worker database. Remove only the region
	// this test resized, using its latest revision after navigation.
	const { regionSchema } = await import("@solid-imager/core/tagging");
	const mediaId = E2E_PRIMARY_MEDIA_ID;
	const response = await apiRequest(page.request, "ai/listRegions", {
		mediaId,
	});
	const region = regionSchema
		.array()
		.assert(await response.json())
		.find((row) => `#region-${row.id}` === new URL(regionUrl).hash);
	if (!region) throw new Error("Missing saved manual region");
	await expect(
		await apiRequest(page.request, "ai/changeRegion", {
			action: "delete",
			mediaId,
			id: region.id,
			revision: region.revision,
		}),
	).toBeOK();
});

test("keeps committed revisions after a failed batch item", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowResponseFailure(/changeRegion$/);
	browserHealth.allowConsole(/status of 409 \(Conflict\)/);
	// Let the initial related media request finish before switching tabs.
	const relatedLoaded = page.waitForEvent(
		"requestfinished",
		apiRequestMatches("media/getRelated"),
	);
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await relatedLoaded;
	await page
		.getByRole("button", { name: "その他の操作", exact: true })
		.first()
		.click();
	await page
		.getByRole("menuitem", { name: "キャラクターを検出・切り抜き" })
		.click();
	for (let i = 0; i < 2; i++) {
		await page.getByRole("button", { name: "手動で追加" }).click();
		await page.getByRole("button", { name: "保存", exact: true }).click();
	}
	const list = page.getByRole("region", { name: "領域とプレビュー" });
	await expect(
		list.getByRole("link", { name: "切り抜きをダウンロード" }).nth(1),
	).toBeVisible();
	await page.getByRole("button", { name: "すべて選択" }).click();
	await page.getByRole("button", { name: "すべて解除" }).click();
	const card = list.getByRole("article").first();
	const checkbox = card.getByRole("checkbox");
	const initialBackground = await card.evaluate(
		(element) => getComputedStyle(element).backgroundColor,
	);
	await card.click({ position: { x: 6, y: 6 } });
	await expect(checkbox).toBeChecked();
	await expect(card).not.toHaveCSS("background-color", initialBackground);
	const thumbnail = await card.locator("img").boundingBox();
	if (!thumbnail) throw new Error("Missing region thumbnail");
	await page.mouse.click(
		thumbnail.x + thumbnail.width / 2,
		thumbnail.y + thumbnail.height / 2,
	);
	await expect(checkbox).not.toBeChecked();
	await expect(card).toHaveCSS("background-color", initialBackground);
	for (const number of [1, 2])
		await list
			.getByRole("checkbox", { name: new RegExp("^領域 " + number + " ") })
			.check();
	let requests = 0;
	await page.route("**/ai/regions/changeRegion", (route) =>
		++requests === 2
			? route.fulfill({ status: 409, body: "conflict" })
			: route.continue(),
	);
	await page.getByRole("button", { name: "選択を除外" }).click();
	await expect(
		page.getByRole("tabpanel", { name: /人物領域/ }).getByRole("alert"),
	).toBeVisible();
	await expect(page.getByText(/選択中 1 件/)).toBeVisible();
	await page.getByText("除外を表示").click();
	await page.getByRole("button", { name: "候補に戻す" }).first().click();
	await expect(list.getByRole("checkbox", { name: /候補/ })).toHaveCount(1);
	await expect(list.getByRole("checkbox", { name: /登録済み/ })).toHaveCount(1);
});

test("a delayed job refreshes both the open modal and the inspector without another detection", async ({
	page,
	client: request,
}) => {
	const { apiRequest, routeApi } = await import("./support/api");
	const { E2E_PRIMARY_MEDIA_ID: mediaId } = await import("./support/fixture");
	const { regionSchema } = await import("@solid-imager/core/tagging");
	const add = await apiRequest(request, "ai/changeRegion", {
		mediaId,
		action: "add",
		reason: "job-refresh",
		box: { x: 0, y: 0, width: 1, height: 1 },
	});
	const row = regionSchema
		.array()
		.assert(await add.json())
		.find((item) => item.manualReason === "job-refresh");
	if (!row) throw new Error("Missing job fixture");
	const rename = async (revision: number, label: string) => {
		const response = await apiRequest(request, "ai/changeRegion", {
			mediaId,
			id: row.id,
			revision,
			action: "metadata",
			metadata: { label, description: "", favorite: false, rating: 0 },
		});
		expect(response.ok()).toBe(true);
	};
	await rename(row.revision, "Before job");
	const id = crypto.randomUUID();
	await routeApi(page, "ai/queueRegionTags", (route) =>
		route.fulfill({ json: { jobIds: [id] } }),
	);
	await routeApi(page, "jobs/get", (route) =>
		route.fulfill({
			json: {
				id,
				type: "region_tagging",
				status: "completed",
				mediaSourceId: null,
				parentId: null,
				error: null,
				progress: null,
				artifact: null,
				createdAt: new Date(),
				updatedAt: new Date(),
				startedAt: null,
				finishedAt: null,
				cancelRequestedAt: null,
				cancelledAt: null,
				attemptCount: 1,
				targetMediaId: null,
				targetMediaModifiedAt: null,
			},
		}),
	);
	await page.goto(mediaPath() + "#regions");
	await waitForAppHydration(page);
	const list = page.getByRole("region", { name: "領域とプレビュー" });
	await expect(
		list.getByRole("checkbox", { name: /Before job/ }),
	).toBeVisible();
	const downloads = list.getByRole("link", { name: "切り抜きをダウンロード" });
	await expect(downloads).toHaveCount(
		await list.getByRole("button", { name: "編集", exact: true }).count(),
	);
	await list.getByRole("checkbox", { name: /Before job/ }).click();
	await page.getByText("CCIP抽出", { exact: true }).click();
	await page.getByText("PixAIでタグ抽出", { exact: true }).click();
	const queued = page.waitForRequest((req) =>
		req.url().endsWith("/ai/regions/queue-tags"),
	);
	await page.getByRole("button", { name: "選択した領域を保存" }).click();
	expect((await queued).postDataJSON()).toMatchObject({
		register: true,
		extraction: { ccip: true, gemma2: false, pixai: true },
	});
	await expect(page.getByText(/件の領域の処理を受け付けました/)).toBeVisible();
	await rename(row.revision + 1, "After job");
	await expect(list.getByRole("checkbox", { name: /After job/ })).toBeVisible({
		timeout: 12000,
	});
	await expect(
		list
			.getByRole("article")
			.filter({ hasText: "After job" })
			.getByRole("link", { name: "切り抜きをダウンロード" }),
	).toBeVisible();
	await expect(
		list.getByRole("button", { name: /· After job$/ }),
	).toBeVisible();
});

test("region similarity opens the winning crop on a different parent with real CCIP", async ({
	page,
	client: request,
}) => {
	const { apiRequest } = await import("./support/api");
	const { E2E_PRIMARY_MEDIA_ID, E2E_SIMILAR_MEDIA_ID } =
		await import("./support/fixture");
	const { regionSchema } = await import("@solid-imager/core/tagging");
	async function add(mediaId: string) {
		const reason = crypto.randomUUID();
		const response = await apiRequest(request, "ai/changeRegion", {
			mediaId,
			action: "add",
			reason,
			box: { x: 0, y: 0, width: 0.5, height: 0.5 },
		});
		const row = regionSchema
			.array()
			.assert(await response.json())
			.find((item) => item.manualReason === reason);
		if (!row) throw new Error("Missing crop");
		return row;
	}
	const anchor = await add(E2E_PRIMARY_MEDIA_ID);
	const match = await add(E2E_SIMILAR_MEDIA_ID);
	test.setTimeout(180000);
	await page.setViewportSize({ width: 390, height: 844 });
	const { similarRegionsResultSchema } =
		await import("@solid-imager/core/tagging");
	for (const { id, revision, mediaId } of [anchor, match]) {
		const response = await apiRequest(request, "ai/queueRegionTags", {
			targets: [{ id, revision, mediaId }],
			extraction: { ccip: true, gemma2: false, pixai: false },
		});
		expect(response.ok()).toBe(true);
	}
	await expect
		.poll(
			async () => {
				const response = await apiRequest(request, "ai/similarRegions", {
					id: anchor.id,
					mediaId: anchor.mediaId,
					revision: anchor.revision,
					topK: 24,
				});
				return similarRegionsResultSchema
					.assert(await response.json())
					.matches.map((row) => row.id);
			},
			{ timeout: 90000, intervals: [500, 1000, 2000] },
		)
		.toContain(match.id);
	await page.goto(mediaPath() + "#region-" + anchor.id);
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "似た領域を探す" }).click();
	await expect(page).toHaveURL(/\/search/);
	const result = page.locator(
		'a[href$="' + match.mediaId + "#region-" + match.id + '"]',
	);
	await expect(result).toBeVisible();
	await result.click();
	await expect(page).toHaveURL(
		new RegExp(match.mediaId + "#region-" + match.id + "$"),
	);
	await expect(
		page.getByRole("heading", { name: "名前", exact: true }),
	).toBeVisible();
});
