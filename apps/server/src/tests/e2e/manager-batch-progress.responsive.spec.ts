import { E2E_RECORDING } from "../../../scripts/e2e-recording";
import {
	apiPathPattern,
	apiRequest,
	apiResponse,
	routeApi,
} from "./support/api";
import { selectManagerCategory } from "./support/manager-navigation";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { JobDto } from "@solid-imager/core/jobs";
import { startCcipExtractionResponseSchema } from "@solid-imager/core/tagging";
import {
	E2E_SOURCE_ID,
	E2E_SOURCE_NAME,
	getE2eRuntimeDir,
} from "./support/fixture";
import {
	dismissNotification,
	expect,
	test as base,
	waitForAppHydration,
} from "./support/test";

// Queueing publishes a real SSE event even when the source has no media.
// Keep the shared library out of the dispatcher's inference queue.
const test = base.extend<{ emptySourceId: string }>({
	emptySourceId: async ({ request }, use) => {
		const id = randomUUID();
		const directory = path.join(getE2eRuntimeDir(), id);
		await mkdir(directory);
		try {
			const created = await apiRequest(request, "sources/create", {
				id,
				name: `Remote batch ${id}`,
				type: "local",
				description: null,
				connectionInfo: { path: directory },
			});
			await expect(created).toBeOK();
			try {
				await use(id);
			} finally {
				await expect(
					await apiRequest(request, "sources/delete", { id }),
				).toBeOK();
			}
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	},
});

async function navigateWorkspace(page: Page, label: string, pathname: string) {
	const menuButton = page.getByRole("button", { name: "メニューを開く" });
	if (await menuButton.isVisible()) {
		await menuButton.click();
		await page
			.getByRole("dialog")
			.getByRole("link", { name: label, exact: true })
			.click();
		await expect(page.getByRole("dialog")).toBeHidden();
	} else {
		await page
			.getByRole("link", { name: label, exact: true })
			.filter({ visible: true })
			.click();
	}
	await expect(page).toHaveURL((url) => url.pathname === pathname);
}

function activeBatchJob(
	id: string,
	type: JobDto["type"],
	progress: JobDto["progress"],
): JobDto {
	return {
		id,
		type,
		mediaSourceId: E2E_SOURCE_ID,
		status: "in_progress",
		progress,
		createdAt: new Date(),
		updatedAt: new Date(),
		parentId: null,
		error: null,
		cancelRequestedAt: null,
		cancelledAt: null,
		attemptCount: 1,
		startedAt: new Date(),
		finishedAt: null,
		targetMediaId: null,
		targetMediaModifiedAt: null,
		artifact: null,
	};
}

for (const kind of ["embedding", "ccip", "tagging", "thumbnails"] as const) {
	test(`restores ${kind} batch progress after reload`, async ({
		page,
		browserHealth,
	}, testInfo) => {
		browserHealth.allowRequestFailure(apiPathPattern("jobs/events"));
		const jobId = randomUUID();
		let releaseReconnect: () => void = () => {};
		const reconnectGate = new Promise<void>((resolve) => {
			releaseReconnect = resolve;
		});
		let streamAttempts = 0;
		if (kind === "embedding") {
			await routeApi(page, "jobs/events", async (route) => {
				streamAttempts++;
				if (streamAttempts === 2) await reconnectGate;
				if (streamAttempts <= 2) {
					await route.fulfill({
						status: 200,
						contentType: "text/event-stream",
						body: "event: close\n\n",
					});
				} else await route.continue();
			});
		}
		const job = activeBatchJob(
			jobId,
			kind === "embedding"
				? "extract_embedding_batch"
				: kind === "ccip"
					? "batch_ccip_parent"
					: kind === "tagging"
						? "bulk_tagging_parent"
						: "thumbnail_generation_parent",
			{ processed: 1, failed: 0, total: 4 },
		);
		const endpoint =
			kind === "embedding"
				? "ai/startBatchEmbeddingExtraction"
				: kind === "ccip"
					? "ai/startBatchCcipExtraction"
					: kind === "tagging"
						? "ai/startBatchTagging"
						: "thumbnails/generate";
		// Deterministic job snapshots isolate UI recovery and geometry from AI timing.
		await routeApi(page, endpoint, (route) =>
			route.fulfill({
				json: {
					success: true,
					jobId,
					message: "Batch queued",
					...(kind === "thumbnails" ? { count: 4 } : {}),
				},
			}),
		);
		await routeApi(page, "jobs/get", (route) => route.fulfill({ json: job }));
		await page.goto("/manager");
		await waitForAppHydration(page);
		const category =
			kind === "tagging"
				? "一括タグ付け"
				: kind === "thumbnails"
					? "サムネイル"
					: "ベクトル抽出";
		await selectManagerCategory(page, category);
		if (kind === "ccip") {
			await page.getByRole("combobox", { name: "ベクトル抽出モデル" }).click();
			await page.getByRole("option", { name: "CCIP", exact: true }).click();
		}
		await page
			.getByRole("combobox", {
				name: /^対象ソース(?: |$)/,
			})
			.click();
		await page
			.getByRole("option", { name: E2E_SOURCE_NAME, exact: true })
			.click();
		const start = page.getByRole("button", {
			name:
				kind === "tagging"
					? "タグ付けを開始"
					: kind === "thumbnails"
						? "不足するサムネイルを生成"
						: "抽出を開始",
			exact: true,
		});
		await start.click();
		// The queued notification covers the mobile navigation button for seven seconds.
		await dismissNotification(page, "Batch queued");
		const bar = page.getByRole("progressbar", { name: "一括処理の進捗" });
		await expect(bar).toHaveAttribute("aria-valuenow", "25");
		await expect
			.poll(() =>
				bar.evaluate((element) => {
					const track = element.firstElementChild;
					const fill = track?.firstElementChild;
					return track && fill
						? fill.getBoundingClientRect().width /
								track.getBoundingClientRect().width
						: -1;
				}),
			)
			.toBeCloseTo(0.25, 1);
		if (kind === "embedding") {
			job.progress = { processed: 2, failed: 0, total: 4 };
			releaseReconnect();
			await expect(bar).toHaveAttribute("aria-valuenow", "50");
			// Leave Manager via a real SPA route without starting a paginated search
			// whose idle prefetch could be cancelled by the immediate return.
			await navigateWorkspace(page, "このアプリについて", "/about");
			await expect(
				page.getByRole("heading", {
					level: 1,
					name: "Solid Imagerについて",
					exact: true,
				}),
			).toBeVisible();
			job.progress = { processed: 3, failed: 0, total: 4 };
			await navigateWorkspace(page, "管理", "/manager");
			await expect(bar).toHaveAttribute("aria-valuenow", "75");
			await expect(start).toBeDisabled();
			await expect(
				page.getByRole("combobox", { name: /^対象ソース(?: |$)/ }),
			).toContainText(E2E_SOURCE_NAME);
		}
		await page.reload();
		await expect(bar).toHaveAttribute(
			"aria-valuenow",
			kind === "embedding" ? "75" : "25",
		);
		await expect(start).toBeDisabled();
		if (E2E_RECORDING !== "off") {
			await page.screenshot({
				path: testInfo.outputPath("restored-batch-progress.png"),
				animations: "disabled",
			});
		}
		job.status =
			kind === "ccip"
				? "failed"
				: kind === "thumbnails"
					? "cancelled"
					: "completed";
		job.error = kind === "ccip" ? "One extraction failed" : null;
		job.progress =
			kind === "ccip"
				? { processed: 3, failed: 1, total: 4 }
				: kind === "thumbnails"
					? { processed: 3, failed: 0, total: 4 }
					: { processed: 4, failed: 0, total: 4 };
		await page.reload();
		await expect(bar).toHaveAttribute(
			"aria-valuenow",
			kind === "thumbnails" ? "75" : "100",
		);
		await expect(
			page.getByText(
				kind === "ccip"
					? "ジョブに失敗しました: One extraction failed"
					: kind === "thumbnails"
						? "一括操作をキャンセルしました。"
						: "一括操作が完了しました。",
				{
					exact: true,
				},
			),
		).toBeVisible();
		await expect(start).toBeEnabled();
	});
}

test("shows another client's batch on Manager and after reload", async ({
	page,
	request,
	emptySourceId,
}) => {
	const id = randomUUID();
	let visible = false;
	const activeBatches = "/api/jobs/batches/active";
	const events = "/api/jobs/events";
	// Hold the remote batch snapshot steady across the reload. The event which
	// discovers it comes from a real start request in an independent API client.
	await page.route(`**${activeBatches}`, (route) =>
		route.fulfill({
			json: visible
				? [
						activeBatchJob(id, "batch_ccip_parent", {
							processed: 24,
							failed: 1,
							total: 50,
						}),
					]
				: [],
		}),
	);
	await Promise.all([
		page.waitForResponse(
			(response) => response.ok() && apiResponse("jobs/events")(response),
		),
		page.goto("/manager"),
	]);
	await waitForAppHydration(page);
	const bar = page.getByRole("progressbar", {
		name: "CCIP抽出の進捗",
	});
	await expect(bar).toHaveCount(0);
	visible = true;
	const started = await apiRequest(request, "ai/startBatchCcipExtraction", {
		mediaSourceId: emptySourceId,
	});
	await expect(started).toBeOK();
	const { jobId } = startCcipExtractionResponseSchema.assert(
		await started.json(),
	);
	await expect(bar).toHaveAttribute("aria-valuenow", "50");
	await expect(page.getByText("25 / 50 (50%)")).toBeVisible();
	await expect
		.poll(async () =>
			(await apiRequest(request, "jobs/get", { id: jobId })).json(),
		)
		.toMatchObject({
			status: "completed",
			mediaSourceId: emptySourceId,
			progress: { total: 0 },
		});
	// With no events replayed, the initial connection must reconcile the SSR list.
	const stream = Promise.withResolvers<void>();
	const managerStream = (url: URL) =>
		url.pathname === events && !url.searchParams.has("replaySince");
	let reloaded = false;
	page.on("framenavigated", (frame) => {
		if (frame === page.mainFrame()) reloaded = true;
	});
	let intercepted = false;
	await page.route(managerStream, async (route) => {
		if (!reloaded || intercepted) return route.fallback();
		intercepted = true;
		await stream.promise;
		await route.fulfill({
			contentType: "text/event-stream",
			body: "event: close\n\n",
		});
	});
	let refreshedSnapshots = 0;
	page.on("request", (request) => {
		if (reloaded && new URL(request.url()).pathname === activeBatches)
			refreshedSnapshots++;
	});
	let streamRequests = 0;
	page.on("request", (request) => {
		if (reloaded && managerStream(new URL(request.url()))) streamRequests++;
	});
	try {
		await page.reload();
		await waitForAppHydration(page);
		expect(refreshedSnapshots).toBe(0);
	} finally {
		stream.resolve();
	}
	await expect.poll(() => refreshedSnapshots).toBe(1);
	await expect(bar).toHaveAttribute("aria-valuenow", "50");
	expect(streamRequests).toBe(1);
});
