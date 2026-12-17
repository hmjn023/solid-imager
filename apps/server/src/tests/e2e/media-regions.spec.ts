import { mediaPath } from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

test("manual region persists without running detection and can be rendered", async ({
	page,
}) => {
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
	const modal = page.getByRole("dialog");
	const initialSize = page.viewportSize();
	for (const width of [390, 768, 1280]) {
		await page.setViewportSize({ width, height: 844 });
		const detect = modal.getByRole("button", {
			name: "人物を検出",
			exact: true,
		});
		await expect(detect).toBeVisible();
		await expect
			.poll(async () => modal.evaluate((el) => el.scrollWidth - el.clientWidth))
			.toBeLessThanOrEqual(1);
		const header = await modal
			.locator('[data-slot="dialog-header"]')
			.boundingBox();
		const button = await detect.boundingBox();
		if (!header || !button) throw new Error("Missing crop controls");
		expect(button.y).toBeGreaterThanOrEqual(header.y + header.height + 4);
		for (const name of ["背景を透過", "除外を表示"]) {
			const checkbox = modal.getByRole("checkbox", { name });
			await expect(checkbox).toBeInViewport();
			const control = await checkbox.boundingBox();
			const label = await modal.getByText(name, { exact: true }).boundingBox();
			if (!control || !label) throw new Error("Missing checkbox");
			expect(control.y).toBeGreaterThanOrEqual(header.y + header.height);
			expect(label.x).toBeGreaterThanOrEqual(control.x + control.width + 4);
		}
	}
	if (initialSize) await page.setViewportSize(initialSize);
	await modal.getByRole("button", { name: "手動で追加" }).click();
	await modal.getByRole("button", { name: "保存", exact: true }).click();
	await expect(modal.getByText(/登録済み/).first()).toBeVisible();
	await modal.getByRole("button", { name: "抽出設定" }).click();
	await modal.getByText("Gemma2抽出", { exact: true }).click();
	await expect(
		modal.getByRole("checkbox", { name: "Gemma2抽出" }),
	).toBeChecked();
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await page.reload();
	await waitForAppHydration(page);
	await open();
	await expect(modal.getByRole("button", { name: "プレビュー" })).toHaveCount(
		0,
	);
	await modal.getByRole("button", { name: "抽出設定" }).click();
	await expect(
		modal.getByRole("checkbox", { name: "Gemma2抽出" }),
	).toBeChecked();
	await expect(
		modal.getByRole("checkbox", { name: "CCIP抽出" }),
	).not.toBeChecked();
	await page.keyboard.press("Escape");
	await expect(
		modal.getByRole("link", { name: "切り抜きをダウンロード" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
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
	await box.getByRole("button").click();
	await expect(page).toHaveURL(/#region-/);
	await expect(box.getByRole("button")).toHaveAttribute("aria-pressed", "true");
	await viewer.getByRole("button", { name: /画像ビューアーを開く/ }).click();
	const zoomedBox = modal.locator("[data-viewer-region]").first();
	await expect(zoomedBox).toBeVisible();
	await modal.evaluate(async (el) => {
		await Promise.allSettled(
			el.getAnimations().map((animation) => animation.finished),
		);
	});
	const initialBox = await zoomedBox.boundingBox();
	if (!initialBox) throw new Error("Missing enlarged region");
	await modal.getByRole("button", { name: "拡大", exact: true }).click();
	await expect
		.poll(async () => (await zoomedBox.boundingBox())?.width)
		.toBeCloseTo(initialBox.width * 1.25, 0);
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	await expect(outlines).toHaveAttribute("aria-pressed", "false");
	await page.setViewportSize({ width: 390, height: 844 });
	await page
		.getByRole("button", { name: /1 · 登録済み/ })
		.first()
		.click();
	const name = page.getByRole("textbox", { name: "名前", exact: true });
	await expect(page).toHaveURL(/#region-/);
	await expect(page.locator("img[src^='data:image/']").first()).toBeVisible();
	const beforeSave = renders;
	await name.fill("Mina");
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	const dialog = page.getByRole("alertdialog");
	await dialog.getByRole("button", { name: "この画面に留まる" }).click();
	await expect(name).toHaveValue("Mina");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "1 · Mina", exact: true }),
	).toBeVisible();
	expect(renders).toBe(beforeSave);
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	await page.getByRole("button", { name: "領域を検索" }).click();
	await modal.getByRole("button", { name: "領域を検索" }).click();
	await expect(modal.getByRole("link", { name: /Mina/ })).toBeVisible();
	await modal.getByText("同じ人物にすべて一致").click();
	await expect(modal.getByRole("link", { name: /Mina/ })).toHaveCount(0);
	await modal.getByRole("button", { name: "領域を検索" }).click();
	const previousViews = views;
	await modal.getByRole("link", { name: /Mina/ }).click();
	await expect(name).toHaveValue("Mina");
	await expect.poll(() => views).toBe(previousViews + 1);
	await page.goBack();
	await expect(name).toHaveCount(0);
	await page.goForward();
	await expect(name).toHaveValue("Mina");
	await expect.poll(() => views).toBe(previousViews + 2);
	await page.reload();
	await waitForAppHydration(page);
	await expect(name).toHaveValue("Mina");
	await expect.poll(() => views).toBe(previousViews + 3);
	// The selected editor stays mounted when the management modal changes its box.
	const inspectorCrop = page.getByRole("img", { name: "Mina", exact: true });
	await expect(inspectorCrop).toBeVisible();
	const originalWidth = await inspectorCrop.evaluate(
		(el: HTMLImageElement) => el.naturalWidth,
	);
	expect(originalWidth).toBeGreaterThan(0);
	await page.getByRole("button", { name: "人物領域を管理" }).click();
	await modal
		.getByRole("button", { name: "編集", exact: true })
		.first()
		.click();
	const width = modal.getByRole("spinbutton", { name: "幅 (%)" });
	for (const value of ["150", "150", ""]) {
		await width.fill(value);
		await width.blur();
		await expect(width).toHaveValue("100");
	}
	await width.fill("30");
	await width.blur();
	await modal.getByRole("button", { name: "保存", exact: true }).click();
	await expect(
		modal.getByRole("button", { name: "編集", exact: true }).first(),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect
		.poll(() =>
			inspectorCrop.evaluate((el: HTMLImageElement) => el.naturalWidth),
		)
		.toBe(Math.round(originalWidth / 2));
	await expect(name).toHaveValue("Mina");
	await name.fill("Mina draft");
	await page.getByRole("button", { name: "画像全体", exact: true }).click();
	await dialog.getByRole("button", { name: "移動", exact: true }).click();
	await expect(name).toHaveCount(0);
	await page.getByRole("button", { name: "1 · Mina", exact: true }).click();
	await expect(name).toHaveValue("Mina");
	expect(requests).toEqual([]);
});

test("keeps committed revisions after a failed batch item", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowResponseFailure(/changeRegion$/);
	browserHealth.allowConsole(/status of 409 \(Conflict\)/);
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page
		.getByRole("button", { name: "その他の操作", exact: true })
		.first()
		.click();
	await page
		.getByRole("menuitem", { name: "キャラクターを検出・切り抜き" })
		.click();
	const modal = page.getByRole("dialog");
	for (let i = 0; i < 2; i++) {
		await modal.getByRole("button", { name: "手動で追加" }).click();
		await modal.getByRole("button", { name: "保存", exact: true }).click();
	}
	const list = modal.getByRole("region", { name: "領域とプレビュー" });
	await expect(
		list.getByRole("link", { name: "切り抜きをダウンロード" }).nth(1),
	).toBeVisible();
	const originalSize = page.viewportSize();
	for (const [width, height] of [
		[390, 844],
		[1280, 720],
		[844, 390],
	] as const) {
		await page.setViewportSize({ width, height });
		await modal.evaluate(async (el) => {
			await Promise.allSettled(
				el.getAnimations().map((animation) => animation.finished),
			);
		});
		const original = modal.locator(".crop-original img");
		const save = modal.getByRole("button", { name: "選択した領域を保存" });
		await expect(save).toBeInViewport({ ratio: 1 });
		await expect(original).toBeInViewport();
		await expect
			.poll(() => modal.evaluate((el) => el.scrollHeight - el.clientHeight))
			.toBeLessThanOrEqual(1);
		await list.evaluate((el) => {
			el.scrollTop = 0;
		});
		const before = await original.boundingBox();
		const footer = await save.boundingBox();
		await list.hover();
		await page.mouse.wheel(0, 1000);
		await expect
			.poll(() => list.evaluate((el) => el.scrollTop))
			.toBeGreaterThan(0);
		expect(await original.boundingBox()).toEqual(before);
		expect(await save.boundingBox()).toEqual(footer);
		expect(await modal.evaluate((el) => el.scrollTop)).toBe(0);
	}
	if (originalSize) await page.setViewportSize(originalSize);
	await modal.getByRole("button", { name: "すべて選択" }).click();
	await modal.getByRole("button", { name: "すべて解除" }).click();
	for (const number of [1, 2])
		await modal
			.getByText(new RegExp("領域 " + number + " "))
			.first()
			.click();
	let requests = 0;
	await page.route("**/ai/regions/changeRegion", (route) =>
		++requests === 2
			? route.fulfill({ status: 409, body: "conflict" })
			: route.continue(),
	);
	await modal.getByRole("button", { name: "選択を除外" }).click();
	await expect(modal.getByRole("alert")).toBeVisible();
	await expect(modal.getByText(/選択中 1 件/)).toBeVisible();
	await modal.getByText("除外を表示").click();
	await modal.getByRole("button", { name: "候補に戻す" }).first().click();
	await expect(list.getByText("候補", { exact: true }).first()).toBeVisible();
});

test("a delayed job refreshes both the open modal and the inspector without another detection", async ({
	page,
	request,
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
		.parse(await add.json())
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
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "人物領域を管理" }).click();
	const modal = page.getByRole("dialog");
	await expect(modal.getByText(/Before job/)).toBeVisible();
	const downloads = modal.getByRole("link", { name: "切り抜きをダウンロード" });
	await expect(downloads).toHaveCount(
		await modal.getByRole("button", { name: "編集", exact: true }).count(),
	);
	await modal.getByText(/Before job/).click();
	await modal.getByRole("button", { name: "抽出設定" }).click();
	await modal.getByText("CCIP抽出", { exact: true }).click();
	await modal.getByText("PixAIでタグ抽出", { exact: true }).click();
	await page.keyboard.press("Escape");
	const queued = page.waitForRequest((req) =>
		req.url().endsWith("/ai/regions/queue-tags"),
	);
	await modal.getByRole("button", { name: "選択した領域を保存" }).click();
	expect((await queued).postDataJSON()).toMatchObject({
		register: true,
		extraction: { ccip: true, gemma2: false, pixai: true },
	});
	await expect(modal.getByText(/件の領域の処理を受け付けました/)).toBeVisible();
	await rename(row.revision + 1, "After job");
	await expect(modal.getByText(/After job/)).toBeVisible({ timeout: 12000 });
	await expect(
		modal
			.getByRole("article")
			.filter({ hasText: "After job" })
			.getByRole("link", { name: "切り抜きをダウンロード" }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: /After job/ })).toBeVisible();
});

test("region similarity opens the winning crop on a different parent with real CCIP", async ({
	page,
	request,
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
			.parse(await response.json())
			.find((item) => item.manualReason === reason);
		if (!row) throw new Error("Missing crop");
		return row;
	}
	const anchor = await add(E2E_PRIMARY_MEDIA_ID);
	const match = await add(E2E_SIMILAR_MEDIA_ID);
	test.setTimeout(180000);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(mediaPath() + "#region-" + anchor.id);
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "似た領域を探す" }).click();
	const modal = page.getByRole("dialog");
	await expect(modal.getByText(/CCIPが未抽出/)).toBeVisible();
	await page.keyboard.press("Escape");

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
					.parse(await response.json())
					.matches.map((row) => row.id);
			},
			{ timeout: 90000, intervals: [500, 1000, 2000] },
		)
		.toContain(match.id);
	await page.getByRole("button", { name: "似た領域を探す" }).click();
	const result = modal
		.getByRole("link", { name: /コサイン距離/ })
		.and(modal.locator('a[href$="' + match.id + '"]'));
	await expect(result.locator(".region-box")).toBeVisible();
	await expect(result).toBeInViewport();
	await result.click();
	await expect(page).toHaveURL(
		new RegExp(match.mediaId + "#region-" + match.id + "$"),
	);
	await expect(
		page.getByRole("textbox", { name: "名前", exact: true }),
	).toBeVisible();
});
