import {
	apiPathPattern,
	apiRequest,
	apiRequestMatches,
	routeApi,
} from "./support/api";
import type { JobDto, JobListRequest } from "@solid-imager/core/jobs";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import type { Page } from "./support/browser";
import { E2E_PRIMARY_MEDIA_ID, E2E_SOURCE_ID } from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

const date = new Date("2026-01-01T00:00:00Z");
const jobs: JobDto[] = Array.from({ length: 240 }, (_, i) => ({
	id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
	type:
		i < 220
			? "processMedia"
			: i < 235
				? "source_export"
				: i < 238
					? "auto_tagging"
					: "source_export",
	status:
		i < 220
			? "completed"
			: i < 230
				? "pending"
				: i < 235
					? "in_progress"
					: i < 238
						? "failed"
						: "cancelled",
	mediaSourceId: null,
	parentId: null,
	error: null,
	progress: null,
	artifact: null,
	createdAt: date,
	updatedAt: date,
	startedAt: null,
	finishedAt: null,
	cancelRequestedAt: null,
	cancelledAt: null,
	attemptCount: 0,
	targetMediaId: null,
	targetMediaModifiedAt: null,
}));

async function openJobsFromWorkspace(page: Page): Promise<void> {
	await page.goto("/about");
	await waitForAppHydration(page);
	const menu = page.getByRole("button", {
		name: "メニューを開く",
		exact: true,
	});
	const mobile = await menu.isVisible();
	if (mobile) await menu.click();
	await page.getByRole("link", { name: /^ジョブ(?:（|$)/ }).click();
	await expect(page).toHaveURL(/\/jobs$/);
	if (mobile) await expect(page.locator('[role="dialog"]')).toHaveCount(0);
}

test("shows a download sent by another client without freezing the job screen", async ({
	baseURL,
	browserHealth,
	page,
	client: request,
}) => {
	for (const operation of ["jobs/list", "jobs/types"]) {
		browserHealth.allowRequestFailure(
			apiPathPattern(operation),
			"net::ERR_ABORTED",
		);
	}
	const getDownloads = async () => {
		const response = await apiRequest(request, "jobs/list", {
			type: "downloadImage",
			limit: 20,
			offset: 0,
		});
		expect(response.ok()).toBe(true);
		const { items }: { items: Pick<JobDto, "id" | "status">[] } =
			await response.json();
		return items;
	};
	const originalIds = new Set((await getDownloads()).map(({ id }) => id));
	const subscribed = page.waitForRequest(apiRequestMatches("jobs/events"), {
		timeout: 60_000,
	});
	await page.goto("/jobs", { waitUntil: "domcontentloaded", timeout: 60_000 });
	await waitForAppHydration(page);
	await subscribed;
	const type = page.getByRole("combobox", { name: "ジョブの種類で絞り込む" });
	await type.focus();

	const targetUrl = new URL(
		mediaThumbnailPath(E2E_SOURCE_ID, E2E_PRIMARY_MEDIA_ID),
		baseURL,
	).href;
	const queued = await apiRequest(request, "downloads/start", {
		mediaSourceId: E2E_SOURCE_ID,
		items: [{ targetUrl, fileName: `job-live-${crypto.randomUUID()}.webp` }],
	});
	expect(queued.ok()).toBe(true);
	expect(await queued.json()).toMatchObject({ jobCount: 1 });

	const addedJob = async () =>
		(await getDownloads()).find(({ id }) => !originalIds.has(id));
	await expect.poll(async () => (await addedJob())?.status).toBe("completed");
	const jobId = (await addedJob())?.id;
	if (!jobId) throw new Error("Expected the completed download job");
	const jobButton = page.getByRole("button", { name: new RegExp(jobId) });
	const row = page.getByRole("row").filter({ has: jobButton });
	const completed = row.getByText("完了", { exact: true });
	await expect(completed).toBeVisible();
	await expect(type).toBeFocused();
	await type.press("Enter");
	await expect(
		page.getByRole("option", { name: "メディアのダウンロード", exact: true }),
	).toBeVisible();
	await page.reload({ waitUntil: "domcontentloaded" });
	await waitForAppHydration(page);
	await expect(completed).toBeVisible();
	await jobButton.click();
	await expect(
		page.getByRole("complementary", { name: "ジョブの詳細" }),
	).toBeVisible();
});

test("keeps the active job status visible on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 430, height: 932 });
	const targetReads: string[] = [];
	page.on("request", (request) => {
		if (/^\/api\/jobs\/[^/]+\/targets$/.test(new URL(request.url()).pathname))
			targetReads.push(request.url());
	});
	// Other scenarios can leave cancelled jobs in the shared E2E database.
	await routeApi(page, "jobs/list", (route) => {
		if (
			new URL(route.request().url()).searchParams.get("status") !== "cancelled"
		) {
			return route.continue();
		}
		return route.fulfill({ json: { items: [], total: 0 } });
	});
	await page.goto("/jobs");
	await waitForAppHydration(page);
	const status = page.getByRole("combobox", { name: "ジョブの状態で絞り込む" });
	await expect(status).toHaveText("すべての状態");
	await status.click();
	const updated = page.waitForRequest(
		(request) =>
			apiRequestMatches("jobs/list")(request) &&
			new URL(request.url()).searchParams.get("status") === "cancelled",
	);
	await page
		.getByRole("option", { name: "キャンセル済み", exact: true })
		.click();
	await updated;
	await expect(status).toHaveText("キャンセル済み");
	await expect(status).toBeInViewport();
	expect(targetReads).toEqual([]);
	await expect(
		page.getByRole("heading", { name: "条件に一致するジョブがありません" }),
	).toBeVisible();
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth - innerWidth,
		),
	).toBeLessThanOrEqual(1);
});

test("loads more jobs on scroll and counts all status/type matches beyond the first page", async ({
	page,
	browserHealth,
}) => {
	const requests: JobListRequest[] = [];
	let failMore = true;
	const releasePage = Promise.withResolvers<void>();
	browserHealth.allowResponseFailure(apiPathPattern("jobs/list"));
	browserHealth.allowConsole(
		"Failed to load resource: the server responded with a status of 503",
	);
	await routeApi(page, "jobs/types", (route) =>
		route.fulfill({
			json: ["processMedia", "source_export", "auto_tagging"],
		}),
	);
	await routeApi(page, "jobs/list", async (route) => {
		const query = new URL(route.request().url()).searchParams;
		const input = {
			...Object.fromEntries(query),
			limit: Number(query.get("limit")),
			offset: Number(query.get("offset")),
		} as JobListRequest;
		requests.push(input);
		if (failMore && input.offset > 0) {
			await releasePage.promise;
			await route.fulfill({
				status: 503,
				contentType: "text/plain",
				body: "Service Unavailable",
			});
			return;
		}
		const filtered = jobs.filter(
			(job) =>
				(!input.type || input.type === job.type) &&
				(!input.status ||
					(input.status === "active"
						? ["pending", "in_progress"].includes(job.status)
						: job.status === input.status)),
		);
		await route.fulfill({
			json: {
				items: filtered.slice(input.offset, input.offset + input.limit),
				total: filtered.length,
			},
		});
	});
	await openJobsFromWorkspace(page);
	const rows = page.getByRole("table").locator("tbody tr");
	await expect(rows).toHaveCount(200);
	await expect(
		page.getByText("全240件中200件を表示", { exact: true }),
	).toBeVisible();
	await rows.last().scrollIntoViewIfNeeded();
	try {
		const loading = page.getByRole("button", {
			name: "ジョブ一覧を読み込んでいます...",
			exact: true,
		});
		await expect(loading).toBeDisabled();
		await expect(loading).toHaveAttribute("aria-busy", "true");
		await expect(rows).toHaveCount(200);
	} finally {
		releasePage.resolve();
	}
	await expect(
		page.getByText("ジョブの追加読み込みに失敗しました。再試行してください。", {
			exact: true,
		}),
	).toBeVisible();
	await expect(rows).toHaveCount(200);
	failMore = false;
	await page.getByRole("button", { name: "再試行", exact: true }).click();
	await expect(rows).toHaveCount(240);
	await expect(
		page.getByText("全240件中240件を表示", { exact: true }),
	).toBeVisible();
	expect(requests.some((input) => input.offset === 200)).toBe(true);
	for (const [name, count] of [
		["実行中・待機中", 15],
		["失敗", 3],
		["キャンセル済み", 2],
		["完了", 220],
	] as const) {
		await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
		await expect(
			page.getByText(`全${count}件中${Math.min(count, 200)}件を表示`, {
				exact: true,
			}),
		).toBeVisible();
	}
	await page.getByRole("tab", { name: /^実行中・待機中/ }).click();
	const type = page.getByRole("combobox", { name: "ジョブの種類で絞り込む" });
	await type.click();
	await page.getByRole("option", { name: "AIタグ付け", exact: true }).click();
	await expect(
		page.getByRole("heading", { name: "条件に一致するジョブがありません" }),
	).toBeVisible();
	await page.getByRole("tab", { name: /^失敗/ }).click();
	await expect(rows).toHaveCount(3);
	await expect(
		page.getByText("全3件中3件を表示", { exact: true }),
	).toBeVisible();
	expect(requests.at(-1)).toMatchObject({
		status: "failed",
		type: "auto_tagging",
		offset: 0,
	});
	await page.reload();
	await waitForAppHydration(page);
	await expect(
		page.getByRole("tab", { name: /^すべて/, selected: true }),
	).toBeVisible();
	await expect(type).toHaveText("すべての種類");
});

test("returns to the scrolled job and restores focus on a phone", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 640 });
	await routeApi(page, "jobs/list", (route) =>
		route.fulfill({ json: { items: jobs.slice(0, 60), total: 60 } }),
	);
	await routeApi(page, "jobs/get", (route) =>
		route.fulfill({ json: jobs[30] }),
	);
	await openJobsFromWorkspace(page);
	const table = page.getByRole("table");
	const row = table.locator("tbody tr").nth(30);
	const selected = row.locator("button[aria-pressed]");
	const scrollArea = page
		.locator("[data-management-scroll]")
		.filter({ has: table });
	await selected.scrollIntoViewIfNeeded();
	const scrollTop = () => scrollArea.evaluate((element) => element.scrollTop);
	await expect.poll(scrollTop).toBeGreaterThan(100);
	const offset = await scrollTop();
	await selected.click();
	const detail = page.getByRole("complementary", { name: "ジョブの詳細" });
	await expect(detail).toBeVisible();
	await expect(
		page.getByRole("dialog", { name: "ジョブの詳細" }),
	).toBeVisible();
	await detail.getByRole("button", { name: "ジョブの詳細を閉じる" }).click();
	await expect(selected).toBeFocused();
	expect(await scrollArea.evaluate((element) => element.scrollTop)).toBe(
		offset,
	);
});

test("restores the filtered jobs sidebar and scroll position after media detail", async ({
	page,
	browserHealth,
}) => {
	// Immediately returning to jobs cancels in-flight detail sidebar queries.
	for (const operation of [
		"media/getRelated",
		"characters/list",
		"ips/list",
		"projects/list",
		"projects/listForMedia",
	]) {
		browserHealth.allowRequestFailure(
			apiPathPattern(operation),
			"net::ERR_ABORTED",
		);
	}
	await page.setViewportSize({ width: 1600, height: 900 });
	const items = jobs.slice(0, 60).map((job) => ({
		...job,
		type: "auto_tagging",
		mediaSourceId: E2E_SOURCE_ID,
		targetMediaId: E2E_PRIMARY_MEDIA_ID,
	}));
	await routeApi(page, "jobs/types", (route) =>
		route.fulfill({ json: ["auto_tagging"] }),
	);
	await routeApi(page, "jobs/list", (route) =>
		route.fulfill({ json: { items, total: items.length } }),
	);
	await routeApi(page, "jobs/get", (route) =>
		route.fulfill({ json: items[35] }),
	);
	await openJobsFromWorkspace(page);
	const first = page.getByRole("button", { name: new RegExp(items[0].id) });
	await expect(first).toHaveAttribute("aria-pressed", "true");
	await page.getByRole("button", { name: "メディア詳細を開く" }).click();
	await page.getByRole("button", { name: "一覧に戻る", exact: true }).click();
	await expect(first).toHaveAttribute("aria-pressed", "true");
	await expect(page).toHaveURL(new RegExp(items[0].id));
	const completed = page.getByRole("tab", { name: /^完了/ });
	await completed.click();
	const type = page.getByRole("combobox", { name: "ジョブの種類で絞り込む" });
	await type.click();
	await page.getByRole("option", { name: "AIタグ付け", exact: true }).click();
	const row = page.getByRole("button", { name: new RegExp(items[35].id) });
	await row.scrollIntoViewIfNeeded();
	await row.click();
	const scroll = page.locator('[data-scroll-restoration-id="jobs-list"]');
	const top = () => scroll.evaluate((el) => el.scrollTop);
	await expect.poll(top).toBeGreaterThan(100);
	const offset = await top();
	for (const back of ["toolbar", "browser"]) {
		await page.getByRole("button", { name: "メディア詳細を開く" }).click();
		const button = page.getByRole("button", {
			name: "一覧に戻る",
			exact: true,
		});
		await expect(button).toBeVisible();
		if (back === "toolbar") await button.click();
		else await page.goBack();
		await expect(row).toHaveAttribute("aria-pressed", "true");
		await expect(
			page.getByRole("complementary", { name: "ジョブの詳細" }),
		).toHaveAttribute("data-job-id", items[35].id);
		await expect(completed).toHaveAttribute("aria-selected", "true");
		await expect(type).toHaveText("AIタグ付け");
		await expect.poll(top).toBe(offset);
	}
});
