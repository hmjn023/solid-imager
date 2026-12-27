import { chromium, type Page } from "playwright";
import type { Dataset } from "./data";
import type { Report } from "./report";

async function scroll(page: Page, report: Report) {
	const result = await page
		.locator('[data-media-scroll="search"]')
		.evaluate(async (el) => {
			const distance = Math.min(3000, el.scrollHeight - el.clientHeight);
			const frame = () =>
				new Promise<number>((resolve) => requestAnimationFrame(resolve));
			const start = await frame();
			let previous = start;
			const times = [];
			while (previous - start < 1500) {
				el.scrollTop = (distance * (previous - start)) / 1500;
				const now = await frame();
				times.push(now - previous);
				previous = now;
			}
			const moved = el.scrollTop;
			el.scrollTop = 0;
			return { times, moved, fps: (1000 * times.length) / (previous - start) };
		});
	if (result.moved < 100 || result.times.length < 2)
		throw Error("Grid did not scroll");
	report.add("web.scroll", "ms", result.times);
	report.add("web.scroll", "fps", [result.fps]);
	report.add("web.scroll", "px", [result.moved]);
	report.add("web.scroll", "slow%", [
		(100 * result.times.filter((t) => t > 33.3).length) / result.times.length,
	]);
}

export async function measureWeb(report: Report, url: string, data: Dataset) {
	const browser = await chromium.launch();
	report.conditions.browser = browser.version();
	const times = new Map<string, number[]>();
	const record = (key: string, elapsed: number) => {
		const samples = times.get(key) ?? [];
		samples.push(elapsed);
		times.set(key, samples);
	};
	try {
		for (let i = 0; i < (report.smoke ? 1 : 30); i++) {
			const page = await browser.newPage({
				viewport: { width: 1440, height: 900 },
				locale: "ja-JP",
				deviceScaleFactor: 1,
				reducedMotion: "reduce",
			});
			page.setDefaultTimeout(12000);
			const first = data.rows[0],
				second = data.rows[1],
				last = data.rows[data.rows.length - 1];
			const tile = (id: string) => '[data-media-id="' + id + '"]';
			const detail = (name: string) =>
				'img[alt="' + name + '"][fetchpriority="high"]';
			const errors: string[] = [];
			page.on("response", (response) => {
				if (
					response.request().resourceType() === "image" &&
					response.status() >= 400
				)
					errors.push(response.url());
			});
			await page.addInitScript(() => {
				// Hydration can block the post-decode animation frames even when
				// Chromium already painted a grid image. Keep both timings.
				new PerformanceObserver((list) => {
					for (const entry of list.getEntries()) {
						if (
							"element" in entry &&
							entry.element instanceof HTMLImageElement &&
							entry.element.closest("[data-media-id]")
						) {
							performance.mark("bench-grid-lcp", {
								startTime: entry.startTime,
							});
						}
					}
				}).observe({ type: "largest-contentful-paint" });
				for (const type of ["click", "keydown"])
					window.addEventListener(
						type,
						(e) => performance.mark("bench-action", { startTime: e.timeStamp }),
						true,
					);
				sessionStorage.clear();
			});

			async function painted(
				key: string,
				selector: string,
				initial = false,
				exclude = "",
			) {
				const elapsed = await page.evaluate(
					async ({ selector, initial, exclude }) => {
						const deadline = performance.now() + 12000;
						const frame = () =>
							new Promise<number>((resolve) => requestAnimationFrame(resolve));
						while (performance.now() < deadline) {
							await frame();
							if (exclude && document.querySelector(exclude)) continue;
							const img = document.querySelector(selector);
							if (
								!(img instanceof HTMLImageElement) ||
								!img.complete ||
								!img.naturalWidth
							)
								continue;
							const visible = () => {
								const rect = img.getBoundingClientRect();
								return (
									img.isConnected &&
									img.checkVisibility() &&
									rect.width > 0 &&
									rect.height > 0 &&
									rect.top < innerHeight &&
									rect.bottom > 0 &&
									rect.left < innerWidth &&
									rect.right > 0
								);
							};
							if (!visible()) continue;
							const start = initial
								? 0
								: performance.getEntriesByName("bench-action").at(-1)
										?.startTime;
							if (start === undefined) continue;
							await img.decode();
							await new Promise<void>((resolve) =>
								requestAnimationFrame(() =>
									requestAnimationFrame(() => resolve()),
								),
							);
							if (visible()) return performance.now() - start;
						}
						throw Error(
							"Paint timeout: " +
								selector +
								" " +
								location.pathname +
								" " +
								document.body.innerText.slice(0, 350),
						);
					},
					{ selector, initial, exclude },
				);

				if (typeof elapsed !== "number") throw Error("Missing paint " + key);

				record(key, elapsed);
			}
			const grid = tile(first.id) + " img";
			for (const key of ["cold", "warm"]) {
				await page.goto(
					url +
						(report.conditions.suite === "desktop-spa"
							? "/#/search"
							: "/search"),
					{ waitUntil: "commit" },
				);
				await painted(key, grid, true);
				if (report.conditions.suite !== "desktop-spa")
					await page.waitForFunction(
						() => document.documentElement.dataset.hydrated === "true",
					);
				const gridLcp = await page.evaluate(
					() =>
						performance.getEntriesByName("bench-grid-lcp").at(-1)?.startTime,
				);
				if (gridLcp !== undefined) record(key + ".gridLcp", gridLcp);
			}
			await page.waitForFunction(
				() =>
					document
						.querySelector('[data-media-scroll="search"]')
						?.querySelectorAll("[data-media-id]").length,
			);
			if (i === 0) await scroll(page, report);
			await page.locator(tile(first.id)).first().click();
			await painted("preview", detail(first.fileName));
			await page
				.getByRole("button", { name: "次のメディア", exact: true })
				.click();
			await painted("next", detail(second.fileName));
			// Keep the document and route fixed during the heap series. This avoids
			// measuring navigation history and background grid prefetches as viewer memory.
			if (i === 0) {
				const session = await page.context().newCDPSession(page);
				const heap: number[] = [];
				const open = page.getByRole("button", {
					name: second.fileName + "の画像ビューアーを開く",
					exact: true,
				});
				const dialog = page.getByRole("dialog", {
					name: second.fileName,
					exact: true,
				});
				const used = async () =>
					(await session.send("Runtime.getHeapUsage")).usedSize / 1048576;
				heap.push(await used());
				for (let cycle = 0; cycle < (report.smoke ? 1 : 50); cycle++) {
					await open.click();
					await dialog
						.getByRole("img", { name: second.fileName, exact: true })
						.waitFor();
					await page.keyboard.press("Escape");
					await dialog.waitFor({ state: "hidden" });
					heap.push(await used());
				}
				report.add("web.heap", "MiB", heap);
				report.add("web.heap.delta", "MiB", [heap[heap.length - 1] - heap[0]]);
				await session.detach();
			}
			await page.goto(
				url +
					(report.conditions.suite === "desktop-spa" ? "/#/search" : "/search"),
			);
			await page.locator(grid).first().waitFor();
			if (report.conditions.suite !== "desktop-spa")
				await page.waitForFunction(
					() => document.documentElement.dataset.hydrated === "true",
				);
			const input = page.getByRole("combobox", {
				name: "メディアを検索",
				exact: true,
			});
			await input.fill(last.fileName);
			await input.press("Enter");
			await painted("search", tile(last.id) + " img", false, tile(first.id));
			await page
				.getByRole("button", {
					name: "name:" + last.fileName + "を解除",
					exact: true,
				})
				.click();
			await page.locator(grid).first().waitFor();
			const tag = data.rows.find((row) =>
				row.names.some((label) => label.name === "portrait"),
			);
			if (!tag) throw Error("No portrait fixture");
			await input.fill("tag:portrait");
			await input.press("Enter");
			await painted(
				"tag",
				tile(tag.id) + " img",
				false,
				tile(data.rows[tag === first ? 1 : 0].id),
			);
			if (errors.length) throw Error("Failed images: " + errors.length);
			await page.close();
		}
	} finally {
		await browser.close();
		for (const [key, samples] of times) report.add("web." + key, "ms", samples);
	}
}
