import type { Page } from "@playwright/test";
import { defaultState, encodeSearchSession } from "@solid-imager/core/search";
import { apiRequestMatches } from "./api";
import { E2E_PRIMARY_FILE_NAME } from "./fixture";

export async function seedPrimarySearch(page: Page): Promise<void> {
	// Keep the history fixture to one result so leaving the list cannot
	// cancel an unrelated background fetch for the next page.
	await page.addInitScript(
		(value) =>
			sessionStorage.setItem("solid-imager:search-state:current-all", value),
		encodeSearchSession({
			...defaultState,
			searchQuery: E2E_PRIMARY_FILE_NAME,
		}),
	);
}

// An unfiltered Library fetches a second page in the background. Changing
// filters or servers too soon would cancel that request.
export async function openLibraryWithPrefetch(
	page: Page,
	origin?: string,
): Promise<void> {
	const isSearch = apiRequestMatches("media/search");
	await Promise.all([
		page.waitForEvent("requestfinished", (request) => {
			if (
				!isSearch(request) ||
				(origin !== undefined && new URL(request.url()).origin !== origin)
			)
				return false;
			const params = request.postDataJSON()?.params;
			return Boolean(params?.cursor || params?.offset > 0);
		}),
		page.getByRole("link", { name: "ライブラリ", exact: true }).click(),
	]);
}
