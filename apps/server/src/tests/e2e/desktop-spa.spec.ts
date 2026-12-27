import { openLibraryWithPrefetch } from "./support/library";
import { E2E_RECORDING } from "../../../scripts/e2e-recording";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page, Request, Response } from "@playwright/test";
import { mediaContentPath, mediaThumbnailPath } from "@solid-imager/core/http";
import {
	captureSearchSnapshotResponseSchema,
	defaultState,
} from "@solid-imager/core/search";
import {
	apiPathPattern,
	apiRequest,
	apiRequestMatches,
	routeApi,
} from "./support/api";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_FILE_NAME,
	E2E_SIMILAR_MEDIA_ID,
	E2E_SOURCE_ID,
	E2E_SOURCE_NAME,
	getFixtureMediaPath,
} from "./support/fixture";
import { readClipboardImage } from "./support/image-clipboard";
import {
	withRelatedMedia,
	withRelatedMediaTag,
} from "./support/related-media-fixture";
import {
	dismissNotification,
	expect,
	expectRouteHealthy,
	nativeMediaSandboxMessage,
	test,
} from "./support/test";

const sourcePath = `/sources/${E2E_SOURCE_ID}`;
const mediaPath = `${sourcePath}/${E2E_PRIMARY_MEDIA_ID}`;

test("Desktop SPA copies the original image and opens the original file in a new tab", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowConsole(nativeMediaSandboxMessage);
	await openDesktopSpaRoute(page, mediaPath);
	await expectDesktopSpaMediaDetail(page);
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
		origin: new URL(page.url()).origin,
	});
	await page.getByRole("button", { name: "その他の操作", exact: true }).click();
	await page
		.getByRole("menuitem", { name: "画像をコピー", exact: true })
		.click();
	await expect
		.poll(() => readClipboardImage(page))
		.toEqual({
			width: 256,
			height: 256,
			pixel: [224, 231, 255, 255],
		});
	await dismissNotification(page, "クリップボードにコピーしました");
	await page.getByRole("button", { name: "その他の操作", exact: true }).click();
	const [tab] = await Promise.all([
		page.context().waitForEvent("page", { timeout: 15_000 }),
		page
			.getByRole("menuitem", { name: "原本を新しいタブで開く", exact: true })
			.click(),
	]);
	try {
		await expect(tab).toHaveURL(
			(url) =>
				url.pathname === mediaContentPath(E2E_SOURCE_ID, E2E_PRIMARY_MEDIA_ID),
		);
		await expect(tab.locator("img")).toBeVisible();
		expect(await tab.evaluate(() => document.contentType)).toBe("image/png");
	} finally {
		await tab.close();
	}
});

test("Desktop SPA tag recommendations refresh and survive reload", async ({
	page,
	browserHealth,
}) => {
	// Reloading the page can interrupt primary image revalidation.
	browserHealth.allowRequestFailure(
		mediaContentPath(E2E_SOURCE_ID, E2E_PRIMARY_MEDIA_ID),
		"net::ERR_ABORTED",
	);
	await withRelatedMediaTag(
		page.request,
		async () => {
			await openDesktopSpaRoute(page, mediaPath);
			const related = page.getByRole("region", {
				name: "関連メディア",
				exact: true,
			});
			await related.scrollIntoViewIfNeeded();
			await related
				.getByRole("tab", { name: "タグが近い", exact: true })
				.click();
			const candidate = related.locator(
				`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
			);
			await expect(candidate).toBeVisible();
			await related.getByRole("tab", { name: "おすすめ", exact: true }).click();
			await expect(candidate).toBeVisible();
			const refreshed = page.waitForResponse(
				(response) =>
					apiPathPattern("media/getRelated").test(response.url()) &&
					response.ok(),
			);
			await related
				.getByRole("button", { name: "関連メディアを再取得", exact: true })
				.click();
			await refreshed;
			await expect(candidate).toBeVisible();
			await reloadDesktopSpaRoute(page);
			await related.scrollIntoViewIfNeeded();
			await expect(candidate).toBeVisible();
			await expectNoHorizontalOverflow(page);
		},
		`http://127.0.0.1:${process.env.E2E_PORT}`,
	);
});

test("Desktop SPA related media loads thumbnails and follows the selected image", async ({
	page,
	browserHealth,
}) => {
	// Opening the related image can abort a revalidation of the original being left.
	browserHealth.allowRequestFailure(
		mediaContentPath(E2E_SOURCE_ID, E2E_PRIMARY_MEDIA_ID),
		"net::ERR_ABORTED",
	);
	await withRelatedMedia(
		page.request,
		async () => {
			const expectOriginalLoaded = async (fileName: string) => {
				const image = page.locator("[data-media-viewer]").getByRole("img", {
					name: fileName,
					exact: true,
				});
				await expect
					.poll(() =>
						image.evaluate(
							(element: HTMLImageElement) =>
								element.complete && element.naturalWidth > 0,
						),
					)
					.toBe(true);
			};
			await openDesktopSpaRoute(page, mediaPath);
			await expectOriginalLoaded(E2E_PRIMARY_FILE_NAME);
			const related = page.getByRole("region", {
				name: "関連メディア",
				exact: true,
			});
			await related.scrollIntoViewIfNeeded();
			await related
				.getByRole("tab", { name: "同じキャラ", exact: true })
				.click();
			const candidate = related.locator(
				`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
			);
			await expect(candidate).toBeVisible();
			const thumbnail = candidate.getByRole("img");
			await expect(thumbnail).toHaveAttribute(
				"src",
				new RegExp(mediaThumbnailPath(E2E_SOURCE_ID, E2E_SIMILAR_MEDIA_ID)),
			);
			await expect
				.poll(() =>
					thumbnail.evaluate(
						(image: HTMLImageElement) =>
							image.complete && image.naturalWidth > 0,
					),
				)
				.toBe(true);
			await candidate.click();
			await expect(page).toHaveURL(
				new RegExp(`/#${sourcePath}/${E2E_SIMILAR_MEDIA_ID}$`),
			);
			await expect(
				page.getByRole("heading", { name: E2E_SIMILAR_FILE_NAME, exact: true }),
			).toBeVisible();
			await expectOriginalLoaded(E2E_SIMILAR_FILE_NAME);
			// Reload can replace the viewer while its first image is still loading.
			browserHealth.allowRetriedGet(
				(url) =>
					url.pathname ===
					mediaContentPath(E2E_SOURCE_ID, E2E_SIMILAR_MEDIA_ID),
			);
			await reloadDesktopSpaRoute(page);
			await expectOriginalLoaded(E2E_SIMILAR_FILE_NAME);
			await related.scrollIntoViewIfNeeded();
			await expect(
				related.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
			).toBeVisible();
			await expect(
				related.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`),
			).toHaveCount(0);
			await expectNoHorizontalOverflow(page);
		},
		`http://127.0.0.1:${process.env.E2E_PORT}`,
	);
});

test("Desktop SPA Manager loads clustering thumbnails through managed Blob URLs", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const active = new Set<string>();
		const create = URL.createObjectURL.bind(URL);
		const revoke = URL.revokeObjectURL.bind(URL);
		const update = () => {
			document.documentElement.dataset.activeThumbnailUrls = String(
				active.size,
			);
		};
		URL.createObjectURL = (blob) => {
			const url = create(blob);
			active.add(url);
			update();
			return url;
		};
		URL.revokeObjectURL = (url) => {
			active.delete(url);
			update();
			revoke(url);
		};
	});
	await openDesktopSpaRoute(page, "/manager");
	await page
		.getByRole("button", { name: /キャラクタークラスタリング/ })
		.filter({ visible: true })
		.click();
	const groups = page.getByRole("list", { name: "クラスタ一覧", exact: true });
	const preview = groups.locator("img").first();
	await expect(preview).toHaveAttribute("src", /^blob:/);
	await expect
		.poll(() =>
			preview.evaluate(
				(image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
			),
		)
		.toBe(true);
	await page
		.getByRole("button", { name: "グループ #0 の60枚を確認", exact: true })
		.click();
	const dialog = page.getByRole("dialog");
	const member = dialog.locator("img").first();
	await expect(member).toHaveAttribute("src", /^blob:/);
	await expect
		.poll(() =>
			member.evaluate(
				(image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
			),
		)
		.toBe(true);
	await dialog.getByLabel("閉じる", { exact: true }).click();
	// Hash navigation disposes the Manager without destroying the document,
	// so this catches leaks that a page reload would conceal.
	await page.evaluate(() => {
		window.location.hash = "/jobs";
	});
	await expect(
		page.getByRole("list", { name: "クラスタ一覧", exact: true }),
	).toHaveCount(0);
	await expect
		.poll(() => page.locator("html").getAttribute("data-active-thumbnail-urls"))
		.toBe("0");
	await expectRouteHealthy(page);
});

type PendingImportJob = {
	id: string;
	item?: { targetUrl?: string };
};

function desktopSpaPath(route: string): string {
	const normalized = route.startsWith("/") ? route : `/${route}`;
	return `/#${normalized}`;
}

async function waitForDesktopSpaWorkspace(page: Page): Promise<void> {
	await expect(page.locator('[data-design="workspace"]')).toBeVisible();
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
			}),
	);
}

async function openDesktopSpaRoute(page: Page, route: string): Promise<void> {
	await page.goto(desktopSpaPath(route));
	await waitForDesktopSpaWorkspace(page);
}

async function reloadDesktopSpaRoute(page: Page): Promise<void> {
	await page.reload({ waitUntil: "domcontentloaded" });
	await waitForDesktopSpaWorkspace(page);
}

async function expectDesktopSpaMediaDetail(page: Page): Promise<void> {
	// The hash router commits the URL before the lazy detail route has mounted.
	// Wait for the detail header before asserting viewer content so this check
	// exercises the rendered route rather than the previous screen's image.
	await expect(
		page.getByRole("button", { name: "一覧に戻る", exact: true }),
	).toBeVisible();
	const viewer = page.locator("[data-media-viewer]");
	await expect(viewer).toBeVisible();
	await expect(
		viewer
			.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true })
			.or(viewer.getByText(E2E_PRIMARY_FILE_NAME, { exact: true })),
	).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth -
			document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(1);
}

async function captureDesktopSpaScreenshot(
	page: Page,
	name: string,
): Promise<void> {
	if (E2E_RECORDING === "off") return;
	const screenshotDirectory = path.join(
		tmpdir(),
		"solid-imager-desktop-spa-e2e",
	);
	await mkdir(screenshotDirectory, { recursive: true });
	const mode = process.env.E2E_MODE ?? "unknown";
	await page.screenshot({
		fullPage: true,
		path: path.join(screenshotDirectory, `${mode}-${name}.png`),
	});
}

async function expectWorkspaceShell(page: Page): Promise<void> {
	const workspace = page.locator('[data-design="workspace"]');
	await expect(workspace).toBeVisible();
	await expect(
		workspace.getByRole("link", {
			name: "Solid Imagerのライブラリ",
			exact: true,
		}),
	).toBeVisible();
	await expect(
		workspace.getByRole("navigation", { name: "主要ナビゲーション" }),
	).toBeVisible();
	await expectNoHorizontalOverflow(page);
}

test(
	"Desktop SPA root opens the real shared Library workspace",
	{ tag: "@dev-smoke" },
	async ({ page, browserHealth }) => {
		browserHealth.allowRequestFailure(
			apiPathPattern("media/getThumbnail"),
			"net::ERR_ABORTED",
		);
		const releaseBadgeRefresh = Promise.withResolvers<void>();
		let activeBadgeRequests = 0;
		await routeApi(page, "jobs/badge", async (route) => {
			const refreshing = ++activeBadgeRequests > 1;
			if (refreshing) await releaseBadgeRefresh.promise;
			await route.fulfill({ json: { active: refreshing ? 2 : 1, failed: 0 } });
		});
		await page.route(
			apiPathPattern("jobs/events"),
			(route) =>
				route.fulfill({
					contentType: "text/event-stream",
					headers: { "access-control-allow-origin": "*" },
					body: 'event: message\ndata: {"event":"job-completed","data":{}}\n\nevent: close\n\n',
				}),
			{ times: 1 },
		);
		try {
			await page.goto("/");
			await waitForDesktopSpaWorkspace(page);
			await expect.poll(() => activeBadgeRequests).toBeGreaterThan(1);
			await expect(
				page.getByRole("link", { name: "ジョブ（進行中 1件）", exact: true }),
			).toBeVisible();
			await expect(
				page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
			).toBeVisible();
		} finally {
			releaseBadgeRefresh.resolve();
		}
		await expect(
			page.getByRole("link", { name: "ジョブ（進行中 2件）", exact: true }),
		).toBeVisible();
		await expect(page).toHaveURL(/\/#\/search(?:\?.*)?$/);
		await expectWorkspaceShell(page);
		await expect(
			page.getByRole("link", { name: "ライブラリ", exact: true }),
		).toHaveAttribute("aria-current", "page");
		const skipLink = page.getByRole("button", {
			name: "メインコンテンツへ移動",
		});
		await skipLink.focus();
		await skipLink.press("Enter");
		await expect(page.locator("#main-content")).toBeFocused();
		await expect(page).toHaveURL(/\/#\/search(?:\?.*)?$/);
		await expect(
			page.getByText("すべてのメディア", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText(
				"Standalone routes are now interactive enough for navigation checks.",
				{
					exact: false,
				},
			),
		).toHaveCount(0);
		await expectRouteHealthy(page);
	},
);

test("Desktop SPA links to Scalar on the selected API server", async ({
	page,
}) => {
	await page.goto("/#/about");
	await waitForDesktopSpaWorkspace(page);
	const docs = `http://127.0.0.1:${process.env.E2E_PORT}/docs/scalar`;
	await expect(
		page
			.getByRole("main")
			.getByRole("link", { name: "APIドキュメント", exact: true })
			.first(),
	).toHaveAttribute("href", docs);
	await expect(
		page
			.getByRole("main")
			.getByRole("link", { name: "APIドキュメント", exact: true }),
	).toHaveAttribute("href", docs);
});

test("Desktop SPA Library separates preview selection from current media detail", async ({
	page,
	browserHealth,
}) => {
	// A new preview can supersede the primary image request.
	browserHealth.allowRequestFailure(
		mediaContentPath(E2E_SOURCE_ID, E2E_PRIMARY_MEDIA_ID),
		"net::ERR_ABORTED",
	);
	const checkpoint = browserHealth.requestCheckpoint();
	await openDesktopSpaRoute(page, "/search");
	await expectWorkspaceShell(page);

	const searchInput = page.getByRole("combobox", {
		name: "メディアを検索",
		exact: true,
	});
	await expect(searchInput).toBeVisible();
	await expect(
		page.getByRole("button", {
			name: "検索フィルター、0件の条件",
			exact: true,
		}),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "グリッド表示", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "リスト表示", exact: true }),
	).toBeVisible();

	await searchInput.fill(E2E_PRIMARY_FILE_NAME);
	await searchInput.press("Enter");
	const media = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
	await expect(media).toBeVisible();
	await media.click();
	await expect(page).toHaveURL(/\/#\/search(?:\?.*)?$/);
	await expect(media).toHaveAttribute("aria-current", "true");
	const inspector = page.getByRole("complementary", {
		name: "選択中のメディア",
	});
	await expect(inspector).toBeVisible();
	await expect(inspector).toContainText(E2E_PRIMARY_FILE_NAME);
	await captureDesktopSpaScreenshot(page, "search");
	for (const path of ["/api/imports/events", "/api/sources/*/events"]) {
		expect(browserHealth.apiRequestCountPathSince(checkpoint, path)).toBe(1);
	}

	// `window.open` is emitted on the context even when Chromium does not
	// classify the child as a popup. Keep a bounded wait so a blocked new tab
	// cannot leave this migration suite running indefinitely.
	const popupRequests: Request[] = [];
	const popupResponses: Response[] = [];
	const recordRequest = (request: Request) => {
		if (
			new URL(request.url()).pathname.startsWith("/api/") &&
			request.frame().page() !== page
		)
			popupRequests.push(request);
	};
	const recordResponse = (response: Response) => {
		if (
			new URL(response.url()).pathname.startsWith("/api/") &&
			response.request().frame().page() !== page
		)
			popupResponses.push(response);
	};
	page.context().on("request", recordRequest);
	page.context().on("response", recordResponse);
	const popupPromise = page.context().waitForEvent("page", { timeout: 15_000 });
	await media.click({ button: "right" });
	await page
		.getByRole("menuitem", { name: "詳細を新しいタブで開く", exact: true })
		.click();
	const popup = await popupPromise;
	await waitForDesktopSpaWorkspace(popup);
	await expect(popup).toHaveURL(new RegExp(`/#${mediaPath}$`));
	await expectDesktopSpaMediaDetail(popup);
	for (const [operation, count] of [
		["sources/events", 2],
		["imports/events", 1],
	] as const) {
		const pattern = apiPathPattern(operation);
		await expect
			.poll(
				() =>
					popupRequests.filter((request) => pattern.test(request.url())).length,
			)
			.toBe(count);
		await expect
			.poll(
				() =>
					popupResponses.filter(
						(response) =>
							pattern.test(response.url()) &&
							response.ok() &&
							response
								.headers()
								["content-type"]?.startsWith("text/event-stream"),
					).length,
			)
			.toBe(count);
	}
	await expect
		.poll(() =>
			popupResponses.some(
				(response) =>
					apiPathPattern("media/getDetails").test(response.url()) &&
					response.ok(),
			),
		)
		.toBe(true);
	page.context().off("request", recordRequest);
	page.context().off("response", recordResponse);
	await popup.close();

	await media.dblclick();
	await expect(page).toHaveURL(new RegExp(`/#${mediaPath}$`));
	await expectDesktopSpaMediaDetail(page);
	await expect(
		page.getByRole("radiogroup", { name: "評価", exact: true }),
	).toBeVisible();
	await expect(page.getByText(/^閲覧数: [1-9]\d*$/)).toBeVisible();
	await captureDesktopSpaScreenshot(page, "detail");

	const detailUrl = page.url();
	await reloadDesktopSpaRoute(page);
	await expect(page).toHaveURL(detailUrl);
	await expectDesktopSpaMediaDetail(page);
	await expectRouteHealthy(page);
});

test("Desktop SPA keeps one in-flight first source page while history is saved and after reload", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getThumbnail"),
		"net::ERR_ABORTED",
	);
	const operation = "media/search";
	let release = Promise.withResolvers<void>();
	let requestCount = 0;
	await routeApi(page, operation, async (route) => {
		const params = route.request().postDataJSON()?.params;
		if (params?.cursor || params?.offset > 0) {
			await route.continue();
			return;
		}
		requestCount += 1;
		await release.promise;
		await route.continue();
	});

	const sourceMedia = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
	const expectPendingSourceResults = async (
		load: () => Promise<void>,
		expectedRequests: number,
	) => {
		try {
			await load();
			await expect.poll(() => requestCount).toBe(expectedRequests);
			await expectWorkspaceShell(page);
			await expect(sourceMedia).toHaveCount(0);
			await expect(page).toHaveURL(
				(url) =>
					url.hash.startsWith(`#${sourcePath}?`) &&
					new URLSearchParams(url.hash.split("?")[1]).has("search"),
			);
		} finally {
			release.resolve();
		}
		await expect(sourceMedia).toBeVisible();
		expect(requestCount).toBe(expectedRequests);
	};

	await expectPendingSourceResults(async () => {
		await page.goto(desktopSpaPath(sourcePath), {
			waitUntil: "domcontentloaded",
		});
		await waitForDesktopSpaWorkspace(page);
	}, 1);
	release = Promise.withResolvers<void>();
	await expectPendingSourceResults(() => reloadDesktopSpaRoute(page), 2);
});

test("Desktop SPA source route reloads and exposes source and import dialogs", async ({
	page,
}) => {
	await openDesktopSpaRoute(page, "/sources/");
	await expect(
		page.getByRole("heading", { name: "ページが見つかりません", exact: true }),
	).toBeVisible();

	const snapshot = await apiRequest(page.request, "searchSnapshots/capture", {
		state: { ...defaultState, searchQuery: E2E_PRIMARY_FILE_NAME },
	});
	await expect(snapshot).toBeOK();
	const { id } = captureSearchSnapshotResponseSchema.assert(
		await snapshot.json(),
	);
	await openDesktopSpaRoute(page, `${sourcePath}?search=${id}`);
	await expectWorkspaceShell(page);
	await expect(
		page.getByText(E2E_SOURCE_NAME, { exact: true }).first(),
	).toBeVisible();
	const fileChooser = page.waitForEvent("filechooser");
	await page.getByRole("button", { name: "追加", exact: true }).click();
	await (
		await fileChooser
	).setFiles(getFixtureMediaPath(E2E_PRIMARY_FILE_NAME));
	const upload = page.getByRole("dialog", { name: "メディアをアップロード" });
	await expect(upload.getByLabel("ファイル名", { exact: true })).toHaveValue(
		E2E_PRIMARY_FILE_NAME,
	);
	await upload.getByRole("button", { name: "キャンセル", exact: true }).click();
	await page
		.getByRole("alertdialog")
		.getByRole("button", { name: "破棄して閉じる" })
		.click();
	await expect(upload).toHaveCount(0);
	await expect(page.locator('[data-slot="dialog-backdrop"]')).toHaveCount(0);

	const sourceMedia = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
	await expect(sourceMedia).toBeVisible();
	await sourceMedia.click();
	await expect(
		page.getByRole("complementary", { name: "選択中のメディア" }),
	).toContainText(E2E_PRIMARY_FILE_NAME);
	await page.getByRole("button", { name: "複数選択", exact: true }).click();
	const bulkBar = page.getByTestId("bulk-actions-bar");
	await expect(bulkBar).toContainText("0件選択中");
	const selectAll = bulkBar.getByRole("button", { name: "表示分をすべて選択" });
	await selectAll.click();
	await expect(selectAll).toBeDisabled();
	await expect(sourceMedia).toHaveAttribute("aria-pressed", "true");
	await bulkBar
		.getByRole("button", { name: "一括操作を実行", exact: true })
		.click();
	const bulkDialog = page.getByRole("dialog", {
		name: "一括操作を実行",
		includeHidden: true,
	});
	await expect(bulkDialog).toBeVisible();
	await bulkDialog
		.getByRole("button", { name: "キャンセル", exact: true })
		.click();
	await expect(bulkDialog).toHaveCount(0);
	await bulkBar
		.getByRole("button", { name: "選択を解除", exact: true })
		.click();
	await expect(bulkBar).toBeHidden();
	const expectLoadedDetail = async (navigate: () => Promise<void>) => {
		await Promise.all([
			page.waitForEvent(
				"requestfinished",
				apiRequestMatches("media/getRelated"),
			),
			navigate(),
		]);
		await expect(page).toHaveURL(new RegExp(`/#${mediaPath}$`));
		await expectDesktopSpaMediaDetail(page);
	};
	await expectLoadedDetail(() => sourceMedia.press("Enter"));
	await expectLoadedDetail(() => reloadDesktopSpaRoute(page));

	await openDesktopSpaRoute(page, "/search");
	const addSource = page.getByRole("button", {
		name: "ソースを追加",
		exact: true,
	});
	await expect(addSource).toBeVisible();
	await addSource.click();
	const addDialog = page.getByRole("dialog");
	await expect(
		addDialog.getByRole("heading", { name: "ソースを追加", exact: true }),
	).toBeVisible();
	await expect(
		addDialog.getByRole("textbox", { name: "名前", exact: true }),
	).toBeVisible();
	await addDialog
		.getByRole("button", { name: "キャンセル", exact: true })
		.click();
	await expect(addDialog).toHaveCount(0);

	const sourceActions = page.getByRole("button", {
		name: `${E2E_SOURCE_NAME}の操作`,
		exact: true,
	});
	await sourceActions.click();
	await page.getByRole("menuitem", { name: "編集", exact: true }).click();
	const editDialog = page.getByRole("dialog");
	await expect(
		editDialog.getByRole("heading", { name: "ソースを編集", exact: true }),
	).toBeVisible();
	await editDialog
		.getByRole("button", { name: "キャンセル", exact: true })
		.click();
	await expect(editDialog).toHaveCount(0);

	const pendingImportUrl = new URL(
		mediaContentPath(E2E_SOURCE_ID, E2E_PRIMARY_MEDIA_ID),
		page.url(),
	).toString();
	const addImportResponse = await apiRequest(page.request, "imports/bulkAdd", {
		items: [{ targetUrl: pendingImportUrl }],
	});
	expect(addImportResponse.ok()).toBeTruthy();
	const listImportResponse = await apiRequest(
		page.request,
		"imports/listPending",
	);
	expect(listImportResponse.ok()).toBeTruthy();
	const listPayload: unknown = await listImportResponse.json();
	const pendingJobs = Array.isArray(listPayload)
		? (listPayload as PendingImportJob[])
		: [];
	const pendingJob = pendingJobs.find(
		(job) => job.item?.targetUrl === pendingImportUrl,
	);
	if (!pendingJob) {
		throw new Error(
			`The isolated imports API did not return ${pendingImportUrl} as pending`,
		);
	}

	try {
		await reloadDesktopSpaRoute(page);
		const importButton = page.getByRole("button", { name: /取り込み待ち/ });
		await expect(importButton).toBeEnabled();
		await importButton.click();
		const importDialog = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "取り込み待ち", exact: true }),
		});
		await expect(importDialog).toBeVisible();
		await expect(importDialog).toContainText(pendingImportUrl);
		// Exercise the footer action; the separate icon has the same localized accessible name.
		await importDialog
			.getByRole("button", { name: "閉じる", exact: true })
			.first()
			.click();
		await expect(importDialog).toHaveCount(0);
	} finally {
		const cancelImportResponse = await apiRequest(
			page.request,
			"imports/cancel",
			{
				jobIds: [pendingJob.id],
			},
		);
		expect(cancelImportResponse.ok()).toBeTruthy();
	}
	await expectRouteHealthy(page);
});

test("Desktop SPA Manager, Settings, and Servers use current shared layouts", async ({
	browserHealth,
	page,
}) => {
	await openDesktopSpaRoute(page, "/manager");
	await expectWorkspaceShell(page);
	await expect(
		page.getByRole("heading", { name: "管理", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Entity Manager", exact: true }),
	).toHaveCount(0);
	await expect(
		page.locator('nav[aria-label="管理カテゴリ"]:visible'),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: /^一括タグ付け/ }),
	).toBeVisible();
	await captureDesktopSpaScreenshot(page, "manager");

	await openDesktopSpaRoute(page, "/config");
	await expectWorkspaceShell(page);
	await expect(
		page.getByRole("heading", { name: "設定", exact: true }),
	).toBeVisible();
	await page.getByRole("tab", { name: /^MCP/ }).click();
	await page
		.getByRole("textbox", { name: "ツールを絞り込む" })
		.fill("get_current_view");
	await expect(
		page.getByRole("checkbox", { name: "WebMCP get_current_view" }),
	).toBeChecked();
	await expect(
		page.getByRole("checkbox", { name: "HTTP MCP get_current_view" }),
	).toHaveCount(0);
	await page.getByRole("tab", { name: /^AI/ }).click();
	await expect(
		page.getByRole("group", { name: "AIサービス", exact: true }),
	).toBeVisible();
	await expect(
		page.getByLabel("リモートAIサーバーURL（oRPC）", { exact: true }),
	).toBeVisible();
	const checkAiButton = page.getByRole("button", {
		name: "接続を確認",
		exact: true,
	});
	await expect(checkAiButton).toBeVisible();
	const healthCheckpoint = browserHealth.requestCheckpoint();
	await checkAiButton.click();
	await expect
		.poll(() =>
			browserHealth.apiRequestCountPathSince(
				healthCheckpoint,
				"/api/ai/health",
			),
		)
		.toBe(1);
	await expect(
		page
			.getByText(/サービスを利用できます|AIサービスを利用できません/i)
			.first(),
	).toBeVisible();

	const serverLink = page.getByRole("link", {
		name: "サーバー接続",
		exact: true,
	});
	await expect(serverLink).toBeVisible();
	await serverLink.click();
	await waitForDesktopSpaWorkspace(page);
	await expect(page).toHaveURL(/\/#\/servers$/);

	await expectWorkspaceShell(page);
	await expect(
		page.getByRole("heading", { name: /サーバー接続/i, exact: true }),
	).toBeVisible();
	await expect(page.getByLabel("名前", { exact: true })).toBeVisible();
	await expect(page.getByLabel("サーバーURL", { exact: true })).toBeVisible();
	await expectRouteHealthy(page);
});

test("Desktop SPA opens a linked job inspector on a fresh hash route", async ({
	page,
	request,
}) => {
	const queued = await apiRequest(request, "sources/enqueueExport", {
		id: E2E_SOURCE_ID,
		mode: "ndjson",
		includeImages: false,
	});
	expect(queued.ok()).toBe(true);
	const { id: jobId } = await queued.json();
	await openDesktopSpaRoute(page, "/jobs?jobId=" + jobId);
	const inspector = page.locator('[aria-label="ジョブの詳細"]:visible');
	await expect(inspector).toHaveAttribute("data-job-id", jobId);
	await reloadDesktopSpaRoute(page);
	await expect(inspector).toHaveAttribute("data-job-id", jobId);
});

test(
	"Desktop SPA opens the Library after adding the first server",
	{ tag: "@dev-smoke" },
	async ({ page }) => {
		const fixtureOrigin = `http://127.0.0.1:${process.env.E2E_DESKTOP_SPA_PORT}`;
		await page.addInitScript((origin) => {
			if (location.origin !== origin) return;
			const key = "solid-imager:e2e:store:settings.json";
			if (localStorage.getItem(key)) return;
			localStorage.setItem(
				key,
				JSON.stringify({
					serverSettings: {
						schemaVersion: 1,
						activeServerId: null,
						servers: [],
					},
				}),
			);
		}, fixtureOrigin);

		await page.goto("/");
		const setupHeading = page.getByRole("heading", {
			name: "サーバー接続",
			exact: true,
		});
		await expect(setupHeading).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "保存済みサーバー", exact: true }),
		).toHaveCount(0);
		await expect(
			page.getByRole("navigation", { name: "主要ナビゲーション" }),
		).toHaveCount(0);
		await expectRouteHealthy(page);

		const apiOrigin = `http://127.0.0.1:${process.env.E2E_PORT}`;
		await page.getByLabel("名前", { exact: true }).fill("E2E server");
		await page.getByLabel("サーバーURL", { exact: true }).fill(apiOrigin);
		await page
			.getByRole("button", { name: "サーバーを追加", exact: true })
			.click();

		await expectWorkspaceShell(page);
		await expect(setupHeading).toHaveCount(0);
		await expect(page).toHaveURL(/\/#\/search(?:\?.*)?$/);
		const libraryItem = page.locator(
			`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`,
		);
		await expect(libraryItem).toBeVisible();
		await reloadDesktopSpaRoute(page);
		await expect(libraryItem).toBeVisible();
		await expectRouteHealthy(page);
	},
);

test(
	"Desktop SPA server edits and selection reload the persisted connection and fresh query data",
	{ tag: "@dev-smoke" },
	async ({ page, browserHealth }) => {
		const apiOrigin = `http://127.0.0.1:${process.env.E2E_PORT}`;
		const fixtureOrigin = `http://127.0.0.1:${process.env.E2E_DESKTOP_SPA_PORT}`;
		// The selected server can be reached through the same-origin Vite proxy.
		// Wait for actual tag data before navigating away from the filter.
		const openFiltersAndLoadTags = async () => {
			await Promise.all([
				page.waitForEvent("requestfinished", apiRequestMatches("tags/list")),
				page.getByRole("button", { name: /^検索フィルター、/ }).click(),
			]);
			await page.keyboard.press("Escape");
		};
		const storeKey = "solid-imager:e2e:store:settings.json";
		await page.addInitScript(
			({ key, baseUrl }) => {
				if (localStorage.getItem(key)) return;
				localStorage.setItem(
					key,
					JSON.stringify({
						serverSettings: {
							schemaVersion: 1,
							activeServerId: "e2e-active-server",
							servers: [
								{ id: "e2e-active-server", name: "E2E active", baseUrl },
								{ id: "e2e-other-server", name: "E2E other", baseUrl },
							],
						},
					}),
				);
			},
			{ key: storeKey, baseUrl: apiOrigin },
		);
		const readSettings = () =>
			page.evaluate((key) => {
				const stored = localStorage.getItem(key);
				if (!stored) throw new Error("Expected isolated Desktop SPA settings");
				const state: {
					serverSettings: {
						activeServerId: string;
						servers: Array<{ id: string; name: string; baseUrl: string }>;
					};
				} = JSON.parse(stored);
				return state.serverSettings;
			}, storeKey);

		await openDesktopSpaRoute(page, "/servers");
		await page
			.getByRole("button", { name: "編集", exact: true })
			.first()
			.click();
		await page.getByLabel("名前", { exact: true }).fill("E2E edited active");
		// A second URL reaches the same isolated server through the fixture proxy.
		await page.getByLabel("サーバーURL", { exact: true }).fill(fixtureOrigin);
		await page.evaluate(() =>
			Reflect.set(window, "__e2eOriginalDocument", true),
		);
		let checkpoint = browserHealth.requestCheckpoint();
		await Promise.all([
			page.waitForEvent("domcontentloaded"),
			page.getByRole("button", { name: "変更を保存", exact: true }).click(),
		]);
		await waitForDesktopSpaWorkspace(page);
		expect(
			await page.evaluate(() => Reflect.get(window, "__e2eOriginalDocument")),
		).toBeUndefined();
		const edited = await readSettings();
		const active = edited.servers.find(
			(server) => server.id === edited.activeServerId,
		);
		expect(active).toMatchObject({
			name: "E2E edited active",
			baseUrl: fixtureOrigin,
		});
		expect(active?.id).not.toBe("e2e-active-server");
		await expect(
			page
				.getByRole("complementary", { name: "アプリケーションサイドバー" })
				.getByRole("link", { name: "APIドキュメント", exact: true }),
		).toHaveAttribute("href", `${fixtureOrigin}/docs/scalar`);
		await expect
			.poll(() =>
				browserHealth.apiRequestCountPathSince(checkpoint, "/api/sources"),
			)
			.toBeGreaterThan(0);
		await openLibraryWithPrefetch(page, fixtureOrigin);
		await openFiltersAndLoadTags();
		await expect(
			page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
		).toBeVisible();
		await expectRouteHealthy(page);

		await page.getByRole("link", { name: "サーバー接続", exact: true }).click();
		await expect(
			page.getByRole("button", { name: "このサーバーを使う", exact: true }),
		).toHaveCount(1);
		await page.evaluate(() =>
			Reflect.set(window, "__e2eOriginalDocument", true),
		);
		checkpoint = browserHealth.requestCheckpoint();
		await Promise.all([
			page.waitForEvent("domcontentloaded"),
			page
				.getByRole("button", { name: "このサーバーを使う", exact: true })
				.click(),
		]);
		await waitForDesktopSpaWorkspace(page);
		expect(
			await page.evaluate(() => Reflect.get(window, "__e2eOriginalDocument")),
		).toBeUndefined();
		const selected = await readSettings();
		expect(selected.activeServerId).toBe("e2e-other-server");
		expect(
			selected.servers.find((server) => server.id === selected.activeServerId),
		).toMatchObject({ name: "E2E other", baseUrl: apiOrigin });
		await expect(
			page
				.getByRole("complementary", { name: "アプリケーションサイドバー" })
				.getByRole("link", { name: "APIドキュメント", exact: true })
				.first(),
		).toHaveAttribute("href", `${apiOrigin}/docs/scalar`);
		await expect
			.poll(() =>
				browserHealth.apiRequestCountPathSince(checkpoint, "/api/sources"),
			)
			.toBeGreaterThan(0);
		await page.getByRole("link", { name: "ライブラリ", exact: true }).click();
		await openFiltersAndLoadTags();
		await expect(
			page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
		).toBeVisible();
		await expectRouteHealthy(page);
	},
);

test("Desktop SPA restores its display language before mounting shared screens", async ({
	page,
}) => {
	await page.addInitScript(() => {
		if (location.protocol === "http:" || location.protocol === "https:")
			localStorage.setItem("solid-imager.locale", "en");
	});
	await openDesktopSpaRoute(page, "/config");
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
	await expect(
		page.getByRole("link", { name: "Settings", exact: true }),
	).toBeVisible();
	await page.getByRole("tab", { name: /Interface/ }).click();
	await expect(page.getByLabel("Display language", { exact: true })).toHaveText(
		"English",
	);
	await reloadDesktopSpaRoute(page);
	await expect(
		page.getByRole("link", { name: "Library", exact: true }),
	).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("Desktop SPA region fragment selects the matching person and protects navigation", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowConsole(nativeMediaSandboxMessage);
	const { regionSchema } = await import("@solid-imager/core/tagging");
	const origin = `http://127.0.0.1:${process.env.E2E_PORT}`;
	const mediaId = E2E_PRIMARY_MEDIA_ID;
	const response = await apiRequest(
		page.request,
		"ai/changeRegion",
		{
			mediaId,
			action: "add",
			reason: "desktop-spa-fragment",
			box: { x: 0, y: 0, width: 1, height: 1 },
		},
		origin,
	);
	const row = regionSchema
		.array()
		.assert(await response.json())
		.find((item) => item.manualReason === "desktop-spa-fragment");
	if (!row) throw new Error("Missing region fixture");
	try {
		// The fragment switches tabs while the initial media panel is loading.
		browserHealth.allowRequestFailure(
			mediaContentPath(E2E_SOURCE_ID, mediaId),
			"net::ERR_ABORTED",
		);
		browserHealth.allowRequestFailure(
			apiPathPattern("media/getRelated"),
			"net::ERR_ABORTED",
		);
		await openDesktopSpaRoute(page, `${mediaPath}#region-${row.id}`);
		await expect(page.getByRole("tab", { name: /人物領域/ })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect(
			page.getByRole("button", { name: "領域 1", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await page
			.getByRole("region", { name: "メディア情報" })
			.getByRole("button", { name: "編集", exact: true })
			.first()
			.click();
		const name = page.getByRole("textbox", { name: "名前", exact: true });
		await expect(name).toBeVisible();
		await name.fill("Draft");
		await page.getByRole("button", { name: "一覧に戻る", exact: true }).click();
		await page
			.getByRole("alertdialog")
			.getByRole("button", { name: "この画面に留まる" })
			.click();
		await expect(name).toHaveValue("Draft");
	} finally {
		await apiRequest(
			page.request,
			"ai/changeRegion",
			{ action: "delete", mediaId, id: row.id, revision: row.revision },
			origin,
		);
	}
});
