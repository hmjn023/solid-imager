import {
	apiPathPattern,
	apiRequest,
	apiRequestMatches,
	apiResponse,
} from "./support/api";
import {
	E2E_PRIMARY_MEDIA_ID,
	E2E_SOURCE_ID,
	mediaPath,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";
import { openPrimarySearch } from "./support/library";
import { mediaActivitySchema } from "@solid-imager/core/media";

test("a detail visit counts once and ratings can be changed and cleared", async ({
	page,
	browserHealth,
}) => {
	const location = { sourceId: E2E_SOURCE_ID, mediaId: E2E_PRIMARY_MEDIA_ID };
	const details = await apiRequest(page.request, "media/getDetails", location);
	expect(details.ok()).toBe(true);
	const original = mediaActivitySchema.assert((await details.json()).activity);
	const firstRating = original.rating === 3 ? 2 : 3;
	const nextRating = firstRating + 1;
	const visitResponses = () =>
		page.waitForResponse(
			(response) => apiResponse("media/recordView")(response) && response.ok(),
		);
	let visits = 0;
	page.on("request", (request) => {
		if (apiRequestMatches("media/recordView")(request)) visits++;
	});
	const picker = page.getByRole("radiogroup", { name: "評価", exact: true });
	const firstStar = picker.getByRole("radio", { name: `星${firstRating}つ` });
	const nextStar = picker.getByRole("radio", { name: `星${nextRating}つ` });
	const clear = page.getByRole("button", { name: "未評価", exact: true });
	try {
		const first = visitResponses();
		await page.goto(mediaPath());
		await first;
		await waitForAppHydration(page);
		const favorite = page.getByRole("button", { name: /お気に入り/ });
		await favorite.click();
		await expect(favorite).toHaveAttribute(
			"aria-pressed",
			String(!original.favorite),
		);
		await firstStar.click();
		await expect(firstStar).toBeChecked();
		await expect(firstStar).toBeEnabled();
		await favorite.press("Tab");
		await expect(firstStar).toBeFocused();
		await firstStar.press("ArrowRight");
		await expect(nextStar).toBeChecked();
		await expect(nextStar).toBeFocused();
		expect(visits).toBe(1);
		const second = visitResponses();
		await page.reload();
		const activity = mediaActivitySchema.assert(await (await second).json());
		await expect(
			page.getByText(`閲覧数: ${activity.viewCount}`, { exact: true }),
		).toBeVisible();
		await expect(favorite).toHaveAttribute(
			"aria-pressed",
			String(!original.favorite),
		);
		await expect(nextStar).toBeChecked();
		expect(activity.lastViewedAt).toBeInstanceOf(Date);
		expect(visits).toBe(2);

		await page.setViewportSize({ width: 320, height: 760 });
		const stars = picker.getByRole("radio");
		await expect(stars).toHaveCount(5);
		for (const control of [...(await stars.all()), clear]) {
			await expect(control).toBeVisible();
			const box = await control.boundingBox();
			if (!box) throw new Error("Rating control is outside the layout");
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(320);
		}

		const pending = Promise.withResolvers<void>();
		const updatePreferences = apiPathPattern("media/updatePreferences");
		browserHealth.allowResponseFailure(updatePreferences);
		browserHealth.allowConsole(/Failed to load resource:.*503/);
		await page.route(
			updatePreferences,
			async (route) => {
				await pending.promise;
				await route.fulfill({
					status: 503,
					json: { code: "SERVICE_UNAVAILABLE", message: "Fixture unavailable" },
				});
			},
			{ times: 1 },
		);
		try {
			await clear.click();
			await expect(clear).toBeDisabled();
			await expect(clear).toBeFocused();
			await expect(nextStar).toBeChecked();
			await page.keyboard.press("Enter");
		} finally {
			pending.resolve();
		}
		await expect(
			page.getByText("メディアの設定を保存できませんでした", { exact: true }),
		).toBeVisible();
		await expect(clear).toBeEnabled();
		await expect(nextStar).toBeChecked();

		await clear.click();
		await expect(picker.getByRole("radio", { checked: true })).toHaveCount(0);
		await expect(clear).toHaveAttribute("aria-pressed", "true");
		const cleared = await apiRequest(
			page.request,
			"media/getDetails",
			location,
		);
		expect(cleared.ok()).toBe(true);
		expect(
			mediaActivitySchema.assert((await cleared.json()).activity).rating,
		).toBe(0);
	} finally {
		const restored = await apiRequest(page.request, "media/updatePreferences", {
			...location,
			data: { rating: original.rating, favorite: original.favorite },
		});
		expect(restored.ok()).toBe(true);
	}
});

test("repeated visits release previous search tiles and detail controls", async ({
	page,
	browserHealth,
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getThumbnail"),
		"net::ERR_ABORTED",
	);
	await page.goto("/search");
	await waitForAppHydration(page);
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getRelated"),
		"net::ERR_ABORTED",
	);
	const origin = await page.evaluate(() => performance.timeOrigin);
	const tile = page
		.locator('[data-media-scroll="search"] [data-media-id]')
		.first();
	const back = page.getByRole("button", { name: "一覧に戻る", exact: true });
	const rating = page.getByRole("radiogroup", { name: "評価", exact: true });
	const refs = await page.evaluateHandle(() => new Array<WeakRef<Element>>());
	const session = await page.context().newCDPSession(page);
	try {
		for (let i = 0; i < 6; i++) {
			// Include the subscriber that opened each shared stream as well as later visits.
			const sample = i <= 2;
			if (sample)
				await tile.evaluate((el, list) => {
					list.push(new WeakRef(el));
				}, refs);
			const [response] = await Promise.all([
				page.waitForResponse(apiResponse("media/recordView")),
				tile.click(),
			]);
			expect(response.ok()).toBe(true);
			await expect(rating).toBeVisible();
			if (sample)
				await rating.evaluate((el, list) => {
					list.push(new WeakRef(el));
				}, refs);
			await back.click();
			await expect(tile).toBeVisible();
		}
		expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
		await expect
			.poll(async () => {
				await session.send("HeapProfiler.collectGarbage");
				return refs.evaluate((list) =>
					list.flatMap((ref, index) =>
						ref.deref()
							? [
									`${index % 2 ? "rating" : "tile"} visit ${Math.floor(index / 2) + 1}`,
								]
							: [],
					),
				);
			})
			.toEqual([]);
	} finally {
		await refs.dispose();
		await session.detach();
	}
});

test("a visit retries with the same ID after leaving the detail page", async ({
	page,
	browserHealth,
}) => {
	const endpoint = apiPathPattern("media/recordView");
	browserHealth.allowResponseFailure(endpoint);
	browserHealth.allowConsole(/Failed to load resource:.*503/);
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const payloads: string[] = [];
	await page.route(endpoint, async (route) => {
		payloads.push(route.request().postData() ?? "");
		if (payloads.length > 1) return route.continue();
		started.resolve();
		await release.promise;
		await route.fulfill({
			status: 503,
			json: { code: "SERVICE_UNAVAILABLE", message: "Fixture unavailable" },
		});
	});
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getThumbnail"),
		"net::ERR_ABORTED",
	);
	browserHealth.allowRequestFailure(
		apiPathPattern("media/getRelated"),
		"net::ERR_ABORTED",
	);
	await openPrimarySearch(page);
	const tile = page
		.locator('[data-media-scroll="search"] [data-media-id]')
		.first();
	try {
		await tile.click();
		await started.promise;
		await page.getByRole("button", { name: "一覧に戻る", exact: true }).click();
		// A pending mutation can hold the previous screen during the router
		// transition. Release the response once history has returned to search.
		await expect(page).toHaveURL((url) => url.pathname === "/search");
	} catch (error) {
		release.resolve();
		throw error;
	}
	const success = page.waitForResponse(
		(response) => apiResponse("media/recordView")(response) && response.ok(),
	);
	release.resolve();
	await success;
	await expect(tile).toBeVisible();
	expect(payloads).toHaveLength(2);
	expect(payloads[0]).toContain("viewId");
	expect(payloads[1]).toBe(payloads[0]);
});
