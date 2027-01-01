import { benchmarkBrowser, openBenchmark } from "./browser";
import type { Dataset } from "./data";
import { memoryPlan, type Report } from "./report";

const scenarios = ["lightbox", "switch", "route"] as const;

async function exercise(
	{ page, session, errors }: Awaited<ReturnType<typeof openBenchmark>>,
	scenario: (typeof scenarios)[number],
	report: Report,
	data: Dataset,
	pid: number,
) {
	const [first, second] = data.rows;

	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const tile = page.locator('[data-media-id="' + first.id + '"]').first();
	const decode = async (name: string) => {
		const selector = 'img[alt="' + name + '"][fetchpriority="high"]';
		await page.locator(selector).waitFor();
		await page.evaluate(async (selector) => {
			const img = document.querySelector(selector);
			if (!(img instanceof HTMLImageElement)) throw Error("Missing image");
			await img.decode();
			return true;
		}, selector);
	};
	const open = async () => {
		await tile.click();
		await decode(first.fileName);
	};
	const dialog = page.getByRole("dialog", {
		name: first.fileName,
		exact: true,
	});
	const cycle = async () => {
		report.signal.throwIfAborted();
		if (scenario === "route") {
			await open();
			await button("一覧に戻る").click();
			await page.waitForURL(/\/search(?:[?#]|$)/);
			await tile.waitFor();
		} else if (scenario === "switch") {
			await button("次のメディア").click();
			await decode(second.fileName);
			await button("前のメディア").click();
			await decode(first.fileName);
		} else {
			await button(first.fileName + "の画像ビューアーを開く").click();
			await dialog
				.getByRole("img", { name: first.fileName, exact: true })
				.waitFor();
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "hidden" });
		}
	};
	await page.navigate("/search");
	await page
		.locator('html[data-hydrated="true"]')
		.waitFor({ state: "attached" });
	const origin = await page.evaluate(() => performance.timeOrigin);
	if (scenario !== "route") await open();

	const series = new Map<string, number[]>();
	const record = (key: string, value: number) => {
		const values = series.get(key) ?? [];
		values.push(value);
		series.set(key, values);
	};
	const { step, warmup, cycles, settleMs } = memoryPlan(report.smoke);
	for (let i = 0; i < warmup; i++) await cycle();
	for (let i = 0; i <= cycles; i += step) {
		if (i) for (let j = 0; j < step; j++) await cycle();
		// Allow delayed recommendations and route cleanup to run before sampling.
		await Bun.sleep(settleMs);
		if ((await page.evaluate(() => performance.timeOrigin)) !== origin)
			throw Error("Document reloaded");
		if (errors.length) throw Error(errors.join(", "));
		await session.send("HeapProfiler.collectGarbage");
		await session.send("HeapProfiler.collectGarbage");
		const { usedSize } = await session.send<{ usedSize: number }>(
			"Runtime.getHeapUsage",
		);
		const { documents, nodes, jsEventListeners } = await session.send<{
			documents: number;
			nodes: number;
			jsEventListeners: number;
		}>("Memory.getDOMCounters");
		record("heap", usedSize / 1048576);
		record("nodes", nodes);
		record("listeners", jsEventListeners);
		record("documents", documents);
		if (process.platform === "linux") {
			const status = await Bun.file("/proc/" + pid + "/status").text();
			const rss = status.match(/^VmRSS:\s+(\d+)/m);
			if (!rss) throw Error("Missing server RSS");
			record("serverRSS", Number(rss[1]) / 1024);
		}
		console.log(
			scenario,
			i,
			usedSize / 1048576,
			nodes,
			jsEventListeners,
			documents,
		);
	}
	for (const [name, values] of series) {
		const key = "memory." + scenario + "." + name;
		const unit = name === "heap" || name === "serverRSS" ? "MiB" : "count";
		report.add(key, unit, values);
		report.add(key + ".delta", unit, [values[values.length - 1] - values[0]]);
	}
}

export async function measureMemory(
	report: Report,
	url: string,
	data: Dataset,
	pid: number,
) {
	const browser = benchmarkBrowser(url);
	try {
		for (const scenario of scenarios) {
			const opened = await openBenchmark(browser);
			const { context } = opened;
			report.conditions.browser = context.metadata.version;
			try {
				await exercise(opened, scenario, report, data, pid);
			} finally {
				await context.dispose();
			}
		}
	} finally {
		await browser.dispose();
	}
}
