import { apiPathPattern } from "./support/api";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { Page } from "@playwright/test";
import { expectDomPreserved } from "./support/dom";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_FILE_NAME,
	E2E_SIMILAR_MEDIA_ID,
	E2E_SOURCE_ID,
	E2E_SOURCE_NAME,
	getFixtureMediaPath,
} from "./support/fixture";
import {
	expect,
	expectRouteHealthy,
	test,
	waitForAppHydration,
} from "./support/test";

const sourcePath = `/sources/${E2E_SOURCE_ID}`;
const mediaPath = (mediaId: string) => `${sourcePath}/${mediaId}`;

const run = promisify(execFile);

function expectSeededMediaDump(contents: string): void {
	const records = contents
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line));
	expect(records).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				id: E2E_PRIMARY_MEDIA_ID,
				fileName: E2E_PRIMARY_FILE_NAME,
			}),
			expect.objectContaining({
				id: E2E_SIMILAR_MEDIA_ID,
				fileName: E2E_SIMILAR_FILE_NAME,
			}),
		]),
	);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth -
			document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(1);
}

test("Workspace routes fit each viewport after hydration @320 @768", async ({
	page,
	browserHealth,
}) => {
	// Leaving Jobs cancels the selected batch's background detail request.
	browserHealth.allowRequestFailure(
		apiPathPattern("jobs/targets"),
		"net::ERR_ABORTED",
	);
	const routes = [
		["/search", "すべてのメディア"],
		[sourcePath, E2E_SOURCE_NAME],
		[mediaPath(E2E_PRIMARY_MEDIA_ID), E2E_PRIMARY_FILE_NAME],
		["/manager", "管理"],
		["/jobs", "ジョブ"],
		["/config", "設定"],
		["/about", "Solid Imagerについて"],
	] as const;

	for (const [path, visibleText] of routes) {
		await page.goto(path);
		await waitForAppHydration(page);
		await expect(
			page
				.locator("#main-content")
				.getByText(visibleText, { exact: true })
				.first(),
		).toBeVisible();
		await expectRouteHealthy(page);
		await expectNoHorizontalOverflow(page);
	}
});

test(
	"Workspace sidebar keeps navigation items separated in a short viewport",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 480 });
		await page.goto("/search");
		await waitForAppHydration(page);

		const sidebar = page.getByRole("complementary", {
			name: "アプリケーションサイドバー",
		});
		await expect(sidebar).toBeVisible();

		const verticalGaps = await sidebar.evaluate((element) => {
			const links = Array.from(element.querySelectorAll("a"))
				.map((link) => link.getBoundingClientRect())
				.filter((rect) => rect.height > 0)
				.sort((first, second) => first.top - second.top);
			return links
				.slice(1)
				.map((rect, index) => rect.top - links[index].bottom);
		});

		expect(verticalGaps.length).toBeGreaterThan(0);
		expect(Math.min(...verticalGaps)).toBeGreaterThanOrEqual(0);
	},
);

test(
	"Workspace wide collection uses selection preview before detail navigation",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await page.setViewportSize({ width: 1600, height: 900 });
		await page.goto(sourcePath);
		await waitForAppHydration(page);

		await page.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`).click();
		await expect(page).toHaveURL(new RegExp(`${sourcePath}(?:\\?[^#]*)?$`));
		const inspector = page.getByRole("complementary", {
			name: "選択中のメディア",
		});
		await expect(inspector).toContainText(E2E_PRIMARY_FILE_NAME);
		await page.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`).click();
		await expect(page).toHaveURL(new RegExp(`${sourcePath}(?:\\?[^#]*)?$`));
		await expect(inspector).toContainText(E2E_SIMILAR_FILE_NAME);
		await expect(
			inspector.getByRole("img", { name: E2E_SIMILAR_FILE_NAME, exact: true }),
		).toBeVisible();

		await page.getByRole("button", { name: "リスト表示", exact: true }).click();
		const row = page.locator(`tr[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
		await row.getByText(E2E_PRIMARY_FILE_NAME, { exact: true }).first().click();
		await expect(page).toHaveURL(new RegExp(`${sourcePath}(?:\\?[^#]*)?$`));
		await expect(inspector).toContainText(E2E_PRIMARY_FILE_NAME);
		await page
			.locator(`tr[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`)
			.getByText(E2E_SIMILAR_FILE_NAME, { exact: true })
			.first()
			.click();
		await expect(inspector).toContainText(E2E_SIMILAR_FILE_NAME);
		await inspector.getByRole("button", { name: "詳細を開く" }).click();
		await expect(page).toHaveURL(
			new RegExp(`${mediaPath(E2E_SIMILAR_MEDIA_ID)}(?:\\?[^#]*)?$`),
		);
	},
);

test(
	"Workspace Manager export downloads its artifact",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await page.goto("/manager");
		await waitForAppHydration(page);

		const categoryNavigation = page.locator(
			'nav[aria-label="管理カテゴリ"]:visible',
		);
		await categoryNavigation
			.getByRole("button", { name: /データ転送/ })
			.first()
			.click();

		const selectTriggers = page.locator(
			'button[aria-haspopup="listbox"]:visible',
		);
		await selectTriggers.nth(0).click();
		await page
			.getByRole("option", { name: E2E_SOURCE_NAME, exact: true })
			.click();
		await selectTriggers.nth(1).click();
		await page
			.getByRole("option", { name: "TARアーカイブ", exact: true })
			.click();
		await page.getByText("元のメディアを含める", { exact: true }).click();
		await expect(
			page.getByRole("checkbox", { name: "元のメディアを含める" }),
		).toBeChecked();
		const download = page.waitForEvent("download");
		await page
			.getByRole("button", { name: "生成してダウンロード", exact: true })
			.click();
		const artifact = await download;
		expect(artifact.suggestedFilename()).toMatch(/\.tar$/);
		expect(await artifact.failure()).toBeNull();
		const artifactPath = await artifact.path();
		if (!artifactPath) throw new Error("TAR download did not produce a file");
		const dump = await run("tar", ["-xOf", artifactPath, "dump.ndjson"]);
		expectSeededMediaDump(dump.stdout);
		const image = await run(
			"tar",
			["-xOf", artifactPath, `images/${E2E_PRIMARY_FILE_NAME}`],
			{ encoding: "buffer" },
		);
		expect(image.stdout).toEqual(
			await readFile(getFixtureMediaPath(E2E_PRIMARY_FILE_NAME)),
		);
	},
);

test(
	"Workspace Manager NDJSON export downloads its artifact",
	{
		tag: "@desktop-only",
	},
	async ({ page }) => {
		await page.goto("/manager");
		await waitForAppHydration(page);

		const categoryNavigation = page.locator(
			'nav[aria-label="管理カテゴリ"]:visible',
		);
		await categoryNavigation
			.getByRole("button", { name: /データ転送/ })
			.first()
			.click();

		const selectTriggers = page.locator(
			'button[aria-haspopup="listbox"]:visible',
		);
		await selectTriggers.nth(0).click();
		await page
			.getByRole("option", { name: E2E_SOURCE_NAME, exact: true })
			.click();
		const download = page.waitForEvent("download");
		await page
			.getByRole("button", { name: "生成してダウンロード", exact: true })
			.click();
		const artifact = await download;
		expect(artifact.suggestedFilename()).toMatch(/\.ndjson$/);
		expect(await artifact.failure()).toBeNull();
		const artifactPath = await artifact.path();
		if (!artifactPath)
			throw new Error("NDJSON download did not produce a file");
		expectSeededMediaDump(await readFile(artifactPath, "utf8"));
	},
);

test(
	"Workspace search filter opens and switches modes without remounting media results",
	{ tag: "@dom-stability" },
	async ({ page }) => {
		await page.goto("/search");
		await waitForAppHydration(page);

		// The second page switches the initial grid to virtual rows. Capture the
		// node after that transition to isolate changes caused by the filter.
		const firstMedia = page
			.locator(".virtualized-media-row [data-media-id]")
			.first();
		await expect(firstMedia).toBeVisible();
		await page.evaluate(() => {
			const state = window as Window & {
				__workspaceSawLoadingFallback?: boolean;
				__workspaceLoadingObserver?: MutationObserver;
			};
			state.__workspaceSawLoadingFallback = false;
			state.__workspaceLoadingObserver = new MutationObserver(() => {
				if (
					document.body.textContent?.includes("画面を読み込んでいます") ||
					document.body.textContent?.includes("検索結果を読み込んでいます")
				) {
					state.__workspaceSawLoadingFallback = true;
				}
			});
			state.__workspaceLoadingObserver.observe(document.body, {
				childList: true,
				subtree: true,
			});
		});

		await expectDomPreserved({ firstMedia }, async () => {
			const filterButton = page.getByRole("button", {
				name: /検索フィルター、\d+件の条件/,
			});
			await filterButton.click();
			const filterDialog = page.getByRole("dialog", { name: "検索フィルター" });
			await expect(filterDialog).toBeVisible();

			await expect(filterDialog.getByRole("combobox").first()).toBeVisible();
			const comboboxNames = await filterDialog
				.getByRole("combobox")
				.evaluateAll((elements) =>
					elements.map((element) => {
						const labelledBy = element.getAttribute("aria-labelledby");
						return (
							element.getAttribute("aria-label") ??
							(labelledBy
								? document.getElementById(labelledBy)?.textContent?.trim()
								: "")
						);
					}),
				);
			expect(comboboxNames.length).toBeGreaterThan(0);
			expect(comboboxNames.every(Boolean)).toBe(true);
			const advanced = filterDialog.getByRole("button", {
				name: "詳細",
				exact: true,
			});
			await advanced.click();
			await expect(advanced).toHaveAttribute("aria-pressed", "true");
			const simple = filterDialog.getByRole("button", {
				name: "簡易",
				exact: true,
			});
			await simple.click();
			await expect(simple).toHaveAttribute("aria-pressed", "true");

			await filterDialog.getByRole("button", { name: "閉じる" }).click();
			await filterButton.click();
			await expect(filterDialog).toBeVisible();
		});
		const sawLoadingFallback = await page.evaluate(() => {
			const state = window as Window & {
				__workspaceSawLoadingFallback?: boolean;
				__workspaceLoadingObserver?: MutationObserver;
			};
			state.__workspaceLoadingObserver?.disconnect();
			return state.__workspaceSawLoadingFallback;
		});
		expect(sawLoadingFallback).toBe(false);
	},
);
