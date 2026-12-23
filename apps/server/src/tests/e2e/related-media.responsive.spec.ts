import { seedPrimarySearch } from "./support/library";
import { E2E_RECORDING } from "../../../scripts/e2e-recording";
import type { Page } from "@playwright/test";
import * as ark from "@solid-imager/core/validation";
import { apiPathPattern, apiRequestInput, apiRoute } from "./support/api";
import { expectDomPreserved } from "./support/dom";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_FILE_NAME,
	E2E_SIMILAR_MEDIA_ID,
	mediaPath,
} from "./support/fixture";
import {
	openRelatedMedia,
	withRelatedMedia,
	withRelatedMediaTag,
} from "./support/related-media-fixture";
import { selectManagerCategory } from "./support/manager-navigation";
import { expect, test, waitForAppHydration } from "./support/test";

const relatedEndpoint = apiPathPattern("media/getRelated");
const relatedSection = (page: Page) =>
	page.getByRole("region", { name: "関連メディア", exact: true });

async function mockEmptyRelatedMedia(page: Page): Promise<void> {
	await page.route(relatedEndpoint, (route) =>
		route.fulfill({
			json: {
				items: [],
				recommendations: [],
				similarityStatus: "available",
			},
		}),
	);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	expect(
		await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		),
	).toBeLessThanOrEqual(1);
}

test(
	"mobile detail switches between media information and related media by swipe and keyboard",
	{ tag: "@mobile-only" },
	async ({ page }) => {
		await withRelatedMediaTag(page.request, async () => {
			await page.goto(mediaPath());
			await waitForAppHydration(page);
			const related = relatedSection(page);
			const tabs = page.getByRole("tablist", { name: "詳細の表示内容" });
			const infoTab = tabs.getByRole("tab", { name: "メディア情報" });
			const relatedTab = tabs.getByRole("tab", { name: "関連メディア" });
			const candidate = related.locator(
				`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
			);
			await expect(infoTab).toHaveAttribute("aria-selected", "true");
			await expect(related).toBeHidden();
			const metadata = page.getByRole("region", { name: "メディア情報" });
			await expect(
				metadata.getByRole("heading", { name: "タグ", exact: true }),
			).toBeVisible();
			await tabs.evaluate((element) =>
				element.scrollIntoView({ block: "center" }),
			);
			const panels = page.locator("[data-media-detail-panels]");
			const bounds = await panels.boundingBox();
			if (!bounds) throw new Error("Missing mobile detail panels");
			const x = Math.round(bounds.x + bounds.width - 24);
			const y = Math.round(bounds.y + 90);
			const session = await page.context().newCDPSession(page);
			try {
				await session.send("Input.dispatchTouchEvent", {
					type: "touchStart",
					touchPoints: [{ x, y }],
				});
				for (let step = 1; step <= 6; step++) {
					await session.send("Input.dispatchTouchEvent", {
						type: "touchMove",
						touchPoints: [{ x: x - (bounds.width * step) / 8, y }],
					});
				}
				await session.send("Input.dispatchTouchEvent", {
					type: "touchEnd",
					touchPoints: [],
				});
			} finally {
				await session.detach();
			}
			await expect(relatedTab).toHaveAttribute("aria-selected", "true");
			await expect(candidate).toBeVisible();
			await expect(metadata).toBeHidden();
			expect(
				await panels.evaluate(
					(element) => element.scrollHeight - element.clientHeight,
				),
			).toBeLessThanOrEqual(1);
			await relatedTab.focus();
			await relatedTab.press("ArrowLeft");
			await expect(infoTab).toBeFocused();
			await infoTab.press("Enter");
			await expect(infoTab).toHaveAttribute("aria-selected", "true");
			await expect(metadata).toBeVisible();
			await expect(related).toBeHidden();
			await expectNoHorizontalOverflow(page);
		});
	},
);

test(
	"mobile detail keeps the requested vertical scroll position around media information",
	{ tag: "@mobile-only" },
	async ({ page }) => {
		await page.goto(mediaPath());
		await waitForAppHydration(page);
		const metadata = page.getByRole("tabpanel", { name: "メディア情報" });
		await expect(page.locator('[data-media-scroll="detail"]')).toBeVisible();
		const errors = await metadata.evaluate((section) => {
			const scroller = section.closest('[data-media-scroll="detail"]');
			if (!scroller) throw new Error("Missing detail scroll container");
			const metadataTop =
				scroller.scrollTop +
				section.getBoundingClientRect().top -
				scroller.getBoundingClientRect().top;
			return [-32, 32].map((offset) => {
				const requested = Math.round(metadataTop + offset);
				scroller.scrollTo({ top: requested, behavior: "instant" });
				return Math.abs(scroller.scrollTop - requested);
			});
		});
		expect(errors).toEqual([0, 0]);
	},
);

test(
	"mobile detail reaches editing without an empty related-media scroll screen",
	{ tag: "@mobile-only" },
	async ({ page }, testInfo) => {
		// Other viewport projects add relations to the shared fixture media.
		await mockEmptyRelatedMedia(page);
		await page.goto(mediaPath());
		await waitForAppHydration(page);
		const related = relatedSection(page);
		await openRelatedMedia(page);
		await expect(
			related.getByText("関連メディアがまだありません"),
		).toBeVisible();
		const metadata = page.getByRole("region", { name: "メディア情報" });
		const descriptionEdit = metadata
			.getByRole("button", {
				name: "編集",
				exact: true,
			})
			.first();
		await page.getByRole("button", { name: "編集欄へ", exact: true }).click();
		await expect(metadata).toBeFocused();
		await expect(descriptionEdit).toBeInViewport();
		await expect(page).toHaveURL(mediaPath());
		await expectNoHorizontalOverflow(page);
		if (E2E_RECORDING !== "off") {
			await page.screenshot({
				path: testInfo.outputPath("detail-metadata.png"),
				animations: "disabled",
			});
		}
		await page.keyboard.press("Tab");
		await expect(descriptionEdit).toBeFocused();
	},
);

test("tag recommendations retain their seed on Back and reload, and refresh without losing content", async ({
	page,
}) => {
	await withRelatedMediaTag(page.request, async () => {
		const requestSchema = ark.object({
			mediaId: ark.string(),
			seed: ark.string().min(1),
		});
		const seeds: string[] = [];
		page.on("request", (request) => {
			if (!apiRoute("media/getRelated")(new URL(request.url()))) return;
			const payload = requestSchema.parse(
				apiRequestInput(request, "media/getRelated"),
			);
			if (payload.mediaId === E2E_PRIMARY_MEDIA_ID) seeds.push(payload.seed);
		});
		await page.goto(mediaPath());
		await waitForAppHydration(page);
		const related = relatedSection(page);
		await openRelatedMedia(page);
		const candidate = related.locator(
			`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
		);
		await expect(candidate).toBeVisible();
		await expect(
			related.getByText("タグが近い", { exact: true }).last(),
		).toBeVisible();
		await related.getByRole("tab", { name: "タグが近い", exact: true }).click();
		await expect(candidate).toBeVisible();
		await expect.poll(() => seeds.length).toBeGreaterThan(0);
		const originalSeed = seeds[0];

		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(relatedEndpoint, async (route) => {
			const response = await route.fetch();
			await gate;
			await route.fulfill({ response });
		});
		const refresh = related.getByRole("button", {
			name: "関連メディアを再取得",
			exact: true,
		});
		try {
			await refresh.click();
			await expect.poll(() => seeds.at(-1)).not.toBe(originalSeed);
			await expect(refresh).toBeDisabled();
			await expect(candidate).toBeVisible();
			await expect(
				related.getByRole("tab", { name: "タグが近い", exact: true }),
			).toHaveAttribute("aria-selected", "true");
		} finally {
			release();
		}
		await expect(refresh).toBeEnabled();
		const refreshedSeed = seeds.at(-1);
		await page.unroute(relatedEndpoint);
		await candidate.click();
		await expect(page).toHaveURL(mediaPath(E2E_SIMILAR_MEDIA_ID));
		await openRelatedMedia(page);
		await expect(
			related.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
		).toBeVisible();
		await page.goBack();
		await expect(page).toHaveURL(mediaPath());
		await openRelatedMedia(page);
		await expect(candidate).toBeVisible();
		const beforeReload = seeds.length;
		await page.reload();
		await waitForAppHydration(page);
		await openRelatedMedia(page);
		await expect(candidate).toBeVisible();
		await expect.poll(() => seeds.length).toBeGreaterThan(beforeReload);
		expect(seeds.at(-1)).toBe(refreshedSeed);
		await expectNoHorizontalOverflow(page);
	});
});

test(
	"failed recommendation refresh preserves candidates and retries the attempted seed",
	{ tag: "@desktop-only" },
	async ({ page, browserHealth }) => {
		await withRelatedMediaTag(page.request, async () => {
			await page.goto(mediaPath());
			await waitForAppHydration(page);
			const related = relatedSection(page);
			await related.scrollIntoViewIfNeeded();
			const candidate = related.locator(
				`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
			);
			await expect(candidate).toBeVisible();
			browserHealth.allowResponseFailure(apiPathPattern("media/getRelated"));
			browserHealth.allowConsole(/503/);
			const seeds: string[] = [];
			let failing = true;
			await page.route(relatedEndpoint, async (route) => {
				const { seed } = ark
					.object({ seed: ark.string() })
					.parse(apiRequestInput(route.request(), "media/getRelated"));
				seeds.push(seed);
				if (!failing) return route.continue();
				await route.fulfill({
					status: 503,
					json: {
						defined: false,
						code: "SERVICE_UNAVAILABLE",
						message: "temporarily unavailable",
					},
				});
			});
			await related
				.getByRole("button", { name: "関連メディアを再取得", exact: true })
				.click();
			await expect(
				related.getByText("関連メディアを更新できませんでした", {
					exact: true,
				}),
			).toBeVisible();
			await expect(candidate).toBeVisible();
			const failedSeed = seeds[0];
			expect(failedSeed).toBeTruthy();
			failing = false;
			await related
				.getByRole("button", { name: "関連メディアを再取得", exact: true })
				.last()
				.click();
			await expect(
				related.getByText("関連メディアを更新できませんでした", {
					exact: true,
				}),
			).toHaveCount(0);
			await expect(candidate).toBeVisible();
			expect(seeds.length).toBeGreaterThan(1);
			expect(new Set(seeds)).toEqual(new Set([failedSeed]));
		});
	},
);

test(
	"related media filters real relations and follows navigation, reload, and browser Back",
	{ tag: "@dom-stability" },
	async ({ page }, testInfo) => {
		await withRelatedMedia(page.request, async () => {
			await page.goto(mediaPath());
			await waitForAppHydration(page);
			const related = relatedSection(page);
			await openRelatedMedia(page);
			const candidate = related.locator(
				`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
			);
			await expect(candidate).toBeVisible();
			await expect(candidate).toHaveCount(1);
			await expect(
				related.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
			).toHaveCount(0);
			for (const name of ["同じキャラ", "同じIP", "おすすめ"]) {
				await expectDomPreserved({ candidate }, async () => {
					const tab = related.getByRole("tab", { name, exact: true });
					await tab.click();
					await expect(tab).toHaveAttribute("aria-selected", "true");
					await expect(candidate).toBeVisible();
				});
			}
			const thumbnail = candidate.getByRole("img");
			await expect
				.poll(() =>
					thumbnail.evaluate(
						(image: HTMLImageElement) =>
							image.complete && image.naturalWidth > 0,
					),
				)
				.toBe(true);
			await expectNoHorizontalOverflow(page);
			if (E2E_RECORDING !== "off") {
				await page.screenshot({
					path: testInfo.outputPath("related-media.png"),
					animations: "disabled",
				});
			}

			await candidate.click();
			await expect(page).toHaveURL(mediaPath(E2E_SIMILAR_MEDIA_ID));
			await expect(
				page.getByRole("heading", { name: E2E_SIMILAR_FILE_NAME, exact: true }),
			).toBeVisible();
			await openRelatedMedia(page);
			await expect(
				related.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
			).toBeVisible();
			await expect(
				related.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`),
			).toHaveCount(0);
			await page.reload();
			await waitForAppHydration(page);
			await openRelatedMedia(page);
			await expect(
				related.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`),
			).toBeVisible();
			await page.goBack();
			await expect(page).toHaveURL(mediaPath());
			await expect(
				page.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
			).toBeVisible();
			await openRelatedMedia(page);
			await expect(candidate).toBeVisible();
			await expectNoHorizontalOverflow(page);
		});
	},
);

test(
	"related navigation preserves the original collection return history",
	{ tag: "@desktop-only" },
	async ({ page, browserHealth }) => {
		await withRelatedMedia(page.request, async () => {
			await seedPrimarySearch(page);
			await page.goto("/about");
			await waitForAppHydration(page);
			await page.getByRole("link", { name: "ライブラリ", exact: true }).click();
			// Restoring the seeded search replaces the current history entry asynchronously.
			await expect(page).toHaveURL(/\/search\?search=[0-9a-f-]{36}$/);
			const collectionUrl = page.url();
			const primary = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
			await primary.focus();
			await primary.press("Enter");
			await expect(page).toHaveURL(mediaPath());
			const related = relatedSection(page);
			await related.scrollIntoViewIfNeeded();
			await related
				.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`)
				.click();
			await expect(page).toHaveURL(mediaPath(E2E_SIMILAR_MEDIA_ID));
			// Going straight back can cancel this detail's pending recommendations.
			browserHealth.allowRequestFailure(
				new RegExp(`/${E2E_SIMILAR_MEDIA_ID}/related(?:\\?|$)`),
				"net::ERR_ABORTED",
			);
			await page
				.getByRole("button", { name: "一覧に戻る", exact: true })
				.click();
			await expect(page).toHaveURL(collectionUrl);
			await expect(primary).toBeVisible();
			await page.goBack();
			await expect(page).toHaveURL("/about");
		});
	},
);

test(
	"related return context does not jump into a different browser history branch",
	{ tag: "@desktop-only" },
	async ({ page, browserHealth }) => {
		// This scenario deliberately leaves details while supplemental queries
		// and the job event connection may still be pending.
		for (const operation of [
			"projects/listForMedia",
			"media/getRelated",
			"jobs/events",
		]) {
			browserHealth.allowRequestFailure(
				apiPathPattern(operation),
				"net::ERR_ABORTED",
			);
		}
		await withRelatedMedia(page.request, async () => {
			await seedPrimarySearch(page);
			await page.goto("/about");
			await waitForAppHydration(page);
			await page.getByRole("link", { name: "ライブラリ", exact: true }).click();
			const primary = page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
			await primary.focus();
			await primary.press("Enter");
			await expect(page).toHaveURL(mediaPath());
			await relatedSection(page).scrollIntoViewIfNeeded();
			await relatedSection(page)
				.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`)
				.click();
			await expect(page).toHaveURL(mediaPath(E2E_SIMILAR_MEDIA_ID));
			await expect(
				page.getByRole("heading", { name: E2E_SIMILAR_FILE_NAME, exact: true }),
			).toBeVisible();
			await page.goBack();
			await expect(page).toHaveURL(mediaPath());
			await expect(
				page.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
			).toBeVisible();
			await page.goBack();
			await expect.poll(() => new URL(page.url()).pathname).toBe("/search");
			await page.goBack();
			await expect(page).toHaveURL("/about");
			const jobsReady = Promise.all(
				["list", "types"].map((procedure) =>
					page.waitForResponse(
						(response) =>
							response.ok() &&
							apiRoute(`jobs/${procedure}`)(new URL(response.url())),
					),
				),
			);
			await page.getByRole("link", { name: /^ジョブ(?:（|$)/ }).click();
			await expect(page).toHaveURL("/jobs");
			await Promise.all(
				(await jobsReady).map((response) => response.finished()),
			);
			await page.getByRole("link", { name: "管理", exact: true }).click();
			await selectManagerCategory(page, "キャラクタークラスタリング");
			await page
				.getByRole("button", { name: "グループ #0 の60枚を確認", exact: true })
				.click();
			await page
				.getByRole("dialog")
				.getByRole("link", {
					name: `${E2E_PRIMARY_FILE_NAME}を開く`,
					exact: true,
				})
				.click();
			await expect(page).toHaveURL(mediaPath());
			await page
				.getByRole("button", { name: "一覧に戻る", exact: true })
				.click();
			await expect.poll(() => new URL(page.url()).pathname).toBe("/search");
			await expect(primary).toBeVisible();
		});
	},
);

test(
	"related loading stays local to the section",
	{ tag: "@desktop-only" },
	async ({ page }) => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(relatedEndpoint, async (route) => {
			const response = await route.fetch();
			await gate;
			await route.fulfill({ response });
		});
		try {
			await page.goto(mediaPath());
			await waitForAppHydration(page);
			await expect(
				page
					.locator("[data-media-viewer]")
					.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
			).toBeVisible();
			await expect(
				page.getByRole("button", { name: "一覧に戻る", exact: true }),
			).toBeVisible();
			const related = relatedSection(page);
			await related.scrollIntoViewIfNeeded();
			await expect(related.getByRole("status")).toBeVisible();
		} finally {
			release();
		}
		await expect(
			relatedSection(page).getByRole("tab", { name: "おすすめ", exact: true }),
		).toBeVisible();
	},
);

for (const failure of ["503", "connectionrefused"] as const) {
	test(
		`related ${failure} failure can be retried without losing the detail`,
		{ tag: "@desktop-only" },
		async ({ page, browserHealth }) => {
			await withRelatedMedia(page.request, async () => {
				browserHealth.allowResponseFailure(apiPathPattern("media/getRelated"));
				browserHealth.allowRequestFailure(
					apiPathPattern("media/getRelated"),
					"ERR_CONNECTION_REFUSED",
				);
				browserHealth.allowConsole(/503|ERR_CONNECTION_REFUSED/);
				let failing = true;
				await page.route(relatedEndpoint, async (route) => {
					if (!failing) return route.continue();
					if (failure === "connectionrefused")
						return route.abort("connectionrefused");
					await route.fulfill({
						status: 503,
						contentType: "application/json",
						body: JSON.stringify({
							defined: false,
							code: "SERVICE_UNAVAILABLE",
							message: "temporarily unavailable",
						}),
					});
				});
				await page.goto(mediaPath());
				await waitForAppHydration(page);
				const related = relatedSection(page);
				await related.scrollIntoViewIfNeeded();
				const retry = related.getByRole("button", {
					name: "関連メディアを再取得",
					exact: true,
				});
				await expect(retry).toBeVisible();
				await expect(
					page.getByRole("heading", {
						name: E2E_PRIMARY_FILE_NAME,
						exact: true,
					}),
				).toBeVisible();
				failing = false;
				await retry.click();
				await expect(
					related.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`),
				).toBeVisible();
			});
		},
	);
}

test(
	"empty related media does not suggest unrelated images",
	{ tag: "@desktop-only" },
	async ({ page }) => {
		await mockEmptyRelatedMedia(page);
		await page.goto(mediaPath());
		await waitForAppHydration(page);
		const related = relatedSection(page);
		await related.scrollIntoViewIfNeeded();
		await expect(
			related.getByRole("tab", { name: "おすすめ", exact: true }),
		).toBeVisible();
		await expect(related.locator("[data-media-id]")).toHaveCount(0);
		await expect(related).toContainText(/見つかりません|ありません/);
	},
);
