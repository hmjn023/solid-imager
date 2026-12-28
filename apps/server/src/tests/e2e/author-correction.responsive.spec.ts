import { E2E_RECORDING } from "../../../scripts/e2e-recording";
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { apiPathPattern, apiRequest, routeApi } from "./support/api";
import {
	E2E_CORRECT_AUTHOR_ID,
	E2E_PRIMARY_MEDIA_ID,
	E2E_PRIMARY_FILE_NAME,
	E2E_WRONG_AUTHOR_ID,
	mediaPath,
} from "./support/fixture";
import { selectManagerCategory } from "./support/manager-navigation";
import { expect, test, waitForAppHydration } from "./support/test";

async function callAuthorApi(
	page: Page,
	name: string,
	input: Record<string, unknown>,
) {
	const response = await apiRequest(page.request, `authors/${name}`, input);
	expect(response.ok()).toBe(true);
	return response.json() as Promise<{ items?: { id: string }[] }>;
}
async function openAuthors(page: Page) {
	await selectManagerCategory(page, "作者・外部アカウント");
	await expect(
		page.getByRole("heading", { name: "作者・外部アカウント", exact: true }),
	).toBeVisible();
}
async function choose(page: Page, label: string, query: string) {
	const input = page.getByRole("combobox", { name: label, exact: true });
	await input.fill(query);
	const option = page
		.getByRole("listbox", { name: label, exact: true })
		.getByRole("option", { name: new RegExp(query) });
	await expect(option).toHaveAttribute(
		"data-key",
		query === "E2E incorrect author"
			? E2E_WRONG_AUTHOR_ID
			: E2E_CORRECT_AUTHOR_ID,
	);
	await option.click();
}

test("large author lists debounce suggestions and preserve selections @desktop-only", async ({
	page,
	browserHealth,
}) => {
	// Opening the author tab can cancel the previous tab's background poll.
	browserHealth.allowRequestFailure(
		apiPathPattern("jobs/activeBatches"),
		"net::ERR_ABORTED",
	);
	const timestamp = new Date().toISOString();
	const authors = Array.from({ length: 3000 }, (_, index) => ({
		id: randomUUID(),
		name: `Bulk author ${index}`,
		accountId: null,
		accounts: [],
		createdAt: timestamp,
		updatedAt: timestamp,
	}));
	await routeApi(page, "authors/list", (route) =>
		route.fulfill({
			json: [
				...authors,
				{
					id: E2E_WRONG_AUTHOR_ID,
					name: "E2E incorrect author",
					accountId: "bulk_source_handle",
					createdAt: timestamp,
					updatedAt: timestamp,
				},
				{
					id: E2E_CORRECT_AUTHOR_ID,
					name: "E2E correct author",
					accountId: null,
					accounts: [
						{
							id: randomUUID(),
							authorId: E2E_CORRECT_AUTHOR_ID,
							platform: "twitter",
							accountId: "bulk_target_handle",
							remoteId: null,
							displayName: null,
							profileUrl: null,
							observedAt: null,
							createdAt: timestamp,
							updatedAt: timestamp,
						},
					],
					createdAt: timestamp,
					updatedAt: timestamp,
				},
			],
		}),
	);
	await page.goto("/manager");
	await waitForAppHydration(page);
	await openAuthors(page);
	await page.getByRole("button", { name: /修正対象の作者の候補/ }).click();
	await expect(page.getByRole("option")).toHaveCount(100);
	const pauseAt = Date.now();
	// The browser clock runs between installation and the pause command.
	await page.clock.install({ time: pauseAt - 60_000 });
	await page.clock.pauseAt(pauseAt);
	const source = page.getByRole("combobox", {
		name: "修正対象の作者",
		exact: true,
	});
	await source.fill("bulk_source_handle");
	await source.fill("E2E incorrect author");
	await expect(source).toHaveValue("E2E incorrect author");
	await expect(source).toBeFocused();
	await page.clock.runFor(149);
	await expect(page.getByRole("option")).toHaveCount(100);
	await page.clock.runFor(1);
	const sourceOption = page.getByRole("option", {
		name: /E2E incorrect author/,
	});
	await expect(sourceOption).toHaveAttribute("data-key", E2E_WRONG_AUTHOR_ID);
	await sourceOption.click();
	await expect(source).toHaveValue(/E2E incorrect author/);

	const target = page.getByRole("combobox", {
		name: "正しい作者（修正先）",
		exact: true,
	});
	await target.fill("bulk_target_handle");
	await page.clock.runFor(150);
	await expect(page.getByRole("option")).toHaveCount(1);
	await target.press("ArrowDown");
	await target.press("Enter");
	await expect(target).toHaveValue(/E2E correct author/);
	await expect(source).toHaveValue(/E2E incorrect author/);

	await target.fill("no matching author");
	await page.clock.runFor(150);
	await expect(page.getByRole("option")).toHaveCount(0);
	await source.focus();
	await expect(target).toHaveValue(/E2E correct author/);
	await expect(
		page.getByRole("button", { name: "この作者を修正先に統合", exact: true }),
	).toBeEnabled();
});

test("author correction preserves coauthors after direct navigation and F5", async ({
	page,
}, testInfo) => {
	const correct = await callAuthorApi(page, "listMedia", {
		authorId: E2E_CORRECT_AUTHOR_ID,
	});
	if (correct.items?.some((item) => item.id === E2E_PRIMARY_MEDIA_ID)) {
		await callAuthorApi(page, "correctMedia", {
			mediaIds: [E2E_PRIMARY_MEDIA_ID],
			sourceAuthorId: E2E_CORRECT_AUTHOR_ID,
			targetAuthorId: E2E_WRONG_AUTHOR_ID,
		});
	}
	await page.goto("/manager");
	await waitForAppHydration(page);
	await openAuthors(page);
	await page.reload();
	await waitForAppHydration(page);
	await openAuthors(page);
	await choose(page, "修正対象の作者", "E2E incorrect author");
	await expect(
		page.getByRole("combobox", { name: "修正対象の作者", exact: true }),
	).toHaveValue(/E2E incorrect author/);
	await expect(
		page.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("link", {
			name: "https://x.com/actual_creator/status/1234567890123456789",
			exact: true,
		}),
	).toBeVisible();
	await choose(page, "正しい作者（修正先）", "E2E correct author");
	await expect(
		page.getByRole("combobox", { name: "修正対象の作者", exact: true }),
	).toHaveValue(/E2E incorrect author/);
	const selection = page.getByRole("checkbox", {
		name: `${E2E_PRIMARY_FILE_NAME}を選択`,
	});
	const thumbnail = page.getByRole("img", {
		name: E2E_PRIMARY_FILE_NAME,
		exact: true,
	});
	await thumbnail.scrollIntoViewIfNeeded();
	const bounds = await thumbnail.boundingBox();
	if (!bounds) throw new Error("Missing author media thumbnail");
	await page.mouse.click(
		bounds.x + bounds.width / 2,
		bounds.y + bounds.height / 2,
	);
	await expect(selection).toBeChecked();
	await selection.press("Space");
	await expect(selection).not.toBeChecked();
	await selection.press("Space");
	if (E2E_RECORDING !== "off") {
		await testInfo.attach("author-management", {
			body: await page.screenshot({ fullPage: true, animations: "disabled" }),
			contentType: "image/png",
		});
	}
	await page
		.getByRole("button", {
			name: "選択したメディアの作者を付け替え",
			exact: true,
		})
		.click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("ほかの作者の関連付けは維持します");
	if (E2E_RECORDING !== "off") {
		await testInfo.attach("author-correction-confirmation", {
			body: await page.screenshot({ fullPage: true, animations: "disabled" }),
			contentType: "image/png",
		});
	}
	await dialog.getByRole("button", { name: "キャンセル", exact: true }).click();
	await expect(
		page.getByRole("checkbox", { name: `${E2E_PRIMARY_FILE_NAME}を選択` }),
	).toBeChecked();
	await page
		.getByRole("button", { name: "この作者を修正先に統合", exact: true })
		.click();
	await expect(dialog).toContainText(
		"ソース絞り込みや選択件数に関係なく全件が対象です",
	);
	await dialog.getByRole("button", { name: "キャンセル", exact: true }).click();
	await page
		.getByRole("button", {
			name: "選択したメディアの作者を付け替え",
			exact: true,
		})
		.click();
	await dialog
		.getByRole("button", { name: "確認して実行", exact: true })
		.click();
	await expect(
		page.getByText("1件の作者を修正しました。", { exact: true }),
	).toBeVisible();
	await expect(
		page.getByText("この作者に紐づくメディアはありません。", { exact: true }),
	).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					document.documentElement.scrollWidth -
					document.documentElement.clientWidth,
			),
		)
		.toBeLessThanOrEqual(1);
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await expect(
		page.getByText("E2E correct author", { exact: true }),
	).toBeVisible();
	await expect(page.getByText("E2E coauthor", { exact: true })).toBeVisible();
	await expect(
		page.getByText("E2E incorrect author", { exact: true }),
	).toHaveCount(0);
	await page.reload();
	await waitForAppHydration(page);
	await expect(
		page.getByText("E2E correct author", { exact: true }),
	).toBeVisible();
	// Restore the fixture so other projects and specs start from the same relation.
	await callAuthorApi(page, "correctMedia", {
		mediaIds: [E2E_PRIMARY_MEDIA_ID],
		sourceAuthorId: E2E_CORRECT_AUTHOR_ID,
		targetAuthorId: E2E_WRONG_AUTHOR_ID,
	});
});

test("a concurrent correction shows a recoverable conflict and does not silently change the selection", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowResponseFailure(apiPathPattern("authors/correctMedia"));
	browserHealth.allowConsole(/409 \(Conflict\)/);
	await page.goto("/manager");
	await waitForAppHydration(page);
	await openAuthors(page);
	await choose(page, "修正対象の作者", "E2E incorrect author");
	await choose(page, "正しい作者（修正先）", "E2E correct author");
	await page
		.getByRole("checkbox", { name: `${E2E_PRIMARY_FILE_NAME}を選択` })
		.press("Space");
	await callAuthorApi(page, "correctMedia", {
		mediaIds: [E2E_PRIMARY_MEDIA_ID],
		sourceAuthorId: E2E_WRONG_AUTHOR_ID,
		targetAuthorId: E2E_CORRECT_AUTHOR_ID,
	});
	try {
		await page
			.getByRole("button", {
				name: "選択したメディアの作者を付け替え",
				exact: true,
			})
			.click();
		const dialog = page.getByRole("dialog");
		await dialog
			.getByRole("button", { name: "確認して実行", exact: true })
			.click();
		await expect(dialog.getByRole("alert")).toContainText(
			"作者の関連付けが変更されています",
		);
		await dialog
			.getByRole("button", { name: "キャンセル", exact: true })
			.click();
		await page
			.getByRole("button", { name: "一覧を再取得", exact: true })
			.click();
		await expect(
			page.getByText("この作者に紐づくメディアはありません。", { exact: true }),
		).toBeVisible();
	} finally {
		await callAuthorApi(page, "correctMedia", {
			mediaIds: [E2E_PRIMARY_MEDIA_ID],
			sourceAuthorId: E2E_CORRECT_AUTHOR_ID,
			targetAuthorId: E2E_WRONG_AUTHOR_ID,
		});
	}
});

test("author list errors recover without losing the management screen", async ({
	page,
	browserHealth,
}) => {
	browserHealth.allowResponseFailure(apiPathPattern("authors/list"));
	browserHealth.allowConsole(/503 \(Service Unavailable\)/);
	let failing = true;
	await routeApi(page, "authors/list", async (route) => {
		if (failing)
			await route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({ message: "Temporary failure" }),
			});
		else await route.continue();
	});
	await page.goto("/manager");
	await waitForAppHydration(page);
	await openAuthors(page);
	await expect(
		page.getByText("作者一覧を取得できませんでした", { exact: true }),
	).toBeVisible();
	failing = false;
	await page.getByRole("button", { name: /再試行|Retry/ }).click();
	await choose(page, "修正対象の作者", "E2E incorrect author");
	await expect(
		page.getByRole("combobox", { name: "修正対象の作者", exact: true }),
	).toHaveValue(/E2E incorrect author/);
	await expect(
		page.getByRole("img", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();
});
