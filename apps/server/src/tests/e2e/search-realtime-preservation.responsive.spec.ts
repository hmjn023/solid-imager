import { randomUUID } from "node:crypto";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import { apiPathPattern } from "./support/api";
import {
	E2E_PRIMARY_FILE_NAME,
	getE2eMediaDir,
	getFixtureMediaPath,
	sourcePath,
} from "./support/fixture";
import { syncFixtureSource } from "./support/source-sync";
import { expect, test, waitForAppHydration } from "./support/test";

const sourceEventsEndpoint = apiPathPattern("sources/events");

test(
	"global search preserves the mobile filter dialog, input value, and focus after an SSE refresh",
	{
		tag: "@mobile-only",
	},
	async ({ browser, page, browserHealth }) => {
		// Source sync events invalidate the list again while its previous refresh is pending.
		browserHealth.allowRequestFailure(
			apiPathPattern("sources/list"),
			"net::ERR_ABORTED",
		);
		const sourceEventsConnected = page.waitForResponse(
			(response) =>
				sourceEventsEndpoint.test(new URL(response.url()).pathname) &&
				response.status() === 200,
		);
		await page.goto("/search");
		await expect(
			page.getByRole("combobox", { name: "メディアを検索", exact: true }),
		).toBeVisible();
		await waitForAppHydration(page);
		await sourceEventsConnected;

		await page.getByRole("button", { name: /^検索フィルター、/ }).click();
		const filterDialog = page.getByRole("dialog");
		const fileNameInput = filterDialog.getByPlaceholder("ファイル名を入力...");
		await expect(filterDialog).toBeVisible();
		await fileNameInput.fill("e2e");
		await fileNameInput.focus();
		await expect(fileNameInput).toBeFocused();

		const syncedFileName = `e2e-global-sse-${randomUUID()}.png`;
		await copyFile(
			getFixtureMediaPath(E2E_PRIMARY_FILE_NAME),
			path.join(getE2eMediaDir(), syncedFileName),
		);

		await syncFixtureSource(browser, page.url());

		await expect(
			page.getByAltText(syncedFileName, { exact: true }),
		).toBeAttached({
			timeout: 30_000,
		});
		await expect(filterDialog).toBeVisible();
		await expect(fileNameInput).toHaveValue("e2e");
		await expect(fileNameInput).toBeFocused();
	},
);

test(
	"source media preserves the mobile filter input and focus after an SSE refresh",
	{
		tag: "@mobile-only",
	},
	async ({ browser, page }) => {
		const sourceEventsConnected = page.waitForResponse(
			(response) =>
				sourceEventsEndpoint.test(new URL(response.url()).pathname) &&
				response.status() === 200,
		);
		await page.goto(sourcePath());
		await expect(
			page.getByRole("button", { name: "追加", exact: true }),
		).toBeVisible();
		await waitForAppHydration(page);
		await sourceEventsConnected;

		await page.getByRole("button", { name: /^検索フィルター、/ }).click();
		const filterDialog = page.getByRole("dialog");
		const fileNameInput = filterDialog.getByPlaceholder("ファイル名を入力...");
		await expect(filterDialog).toBeVisible();
		await fileNameInput.fill("e2e");
		await fileNameInput.focus();
		await expect(fileNameInput).toBeFocused();

		const syncedFileName = `e2e-source-filter-sse-${randomUUID()}.png`;
		await copyFile(
			getFixtureMediaPath(E2E_PRIMARY_FILE_NAME),
			path.join(getE2eMediaDir(), syncedFileName),
		);

		await syncFixtureSource(browser, page.url());

		await expect(
			page.getByAltText(syncedFileName, { exact: true }),
		).toBeAttached({
			timeout: 30_000,
		});
		await expect(filterDialog).toBeVisible();
		await expect(fileNameInput).toHaveValue("e2e");
		await expect(fileNameInput).toBeFocused();
	},
);
