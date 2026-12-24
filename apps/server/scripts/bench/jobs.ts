import { cp } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Dataset } from "./data";
import type { Client } from "./server";
import { JOB_POLL_INTERVAL_MS, type Report } from "./report";

export async function measureJobs(
	report: Report,
	client: Client,
	data: Dataset,
	dir: string,
	kind: string,
) {
	for (const [index, sourceId] of data.sourceIds.entries()) {
		const rows = data.rows.filter((row) => row.mediaSourceId === sourceId);
		const set = index + 1;
		const key =
			"jobs." +
			(kind === "jobs" ? "thumbnail" : kind) +
			(kind !== "jobs" && index === 0 ? ".cold" : "");
		const thumbnail = kind === "jobs";
		if (kind === "import") {
			const path = join(dir, "incoming", sourceId);
			await cp(join(dir, "media", sourceId), path, { recursive: true });
			const start = performance.now();
			const source = await client.sources.create({
				name: "Import " + set,
				type: "local",
				description: null,
				connectionInfo: { path },
			});
			if (!source.id) throw Error("Missing source id");
			const deadline = Date.now() + 120000;
			while (true) {
				const info = await client.sources.get({ id: source.id });
				if (info.syncStatus === "error" || Date.now() > deadline)
					throw Error("Import failed");
				if (info.lastSyncCompletedAt && info.syncStatus === "idle") break;
				await Bun.sleep(JOB_POLL_INTERVAL_MS);
			}
			const elapsed = performance.now() - start;
			const result = await client.media.search({
				sourceId: source.id,
				params: { limit: rows.length },
			});
			if (
				result.total !== rows.length ||
				rows.some(
					(row) => !result.media.some((item) => item.fileName === row.fileName),
				)
			)
				throw Error("Import mismatch");
			report.add(
				"jobs.import",
				"images/s",
				[(rows.length * 1000) / elapsed],
				set,
			);
			continue;
		}
		const folder = join(dir, "thumbnails", sourceId);
		if ((await client.jobs.list({ status: "active" })).total)
			throw Error("Worker is busy before benchmark");
		if (thumbnail) {
			await client.thumbnails.clear({ sourceId });
			for (const row of rows)
				if (await Bun.file(join(folder, row.id + ".webp")).exists())
					throw Error("Thumbnail already exists");
		}
		const start = performance.now();
		const input = { mediaSourceId: sourceId, force: true };
		const response = thumbnail
			? await client.thumbnails.generate({
					sourceId,
					size: 512,
					missingOnly: true,
				})
			: kind === "embedding"
				? await client.ai.startBatchEmbeddingExtraction(input)
				: await client.ai.startBatchTagging(input);
		if (
			!response.success ||
			!response.jobId ||
			("count" in response && response.count !== rows.length)
		)
			throw Error("Batch not accepted: " + response.message);
		const id = response.jobId;
		let job = await client.jobs.get({ id });
		while (job.status === "pending" || job.status === "in_progress") {
			if (performance.now() - start > (thumbnail ? 600000 : 3600000))
				throw Error("Job timeout: " + id);
			await Bun.sleep(JOB_POLL_INTERVAL_MS);
			job = await client.jobs.get({ id });
		}
		const elapsed = performance.now() - start;
		const progress = job.progress;
		report.add(key + ".batchObserved", "ms", [elapsed], set);
		report.add(
			key,
			"errors%",
			[(100 * (progress?.failed ?? rows.length)) / rows.length],
			set,
		);
		report.add(
			key,
			"failed",
			[progress?.failed ?? Number(job.status !== "completed")],
			set,
		);
		if (
			job.status !== "completed" ||
			!progress ||
			progress.processed !== rows.length ||
			progress.total !== rows.length ||
			progress.failed ||
			progress.cancelled
		)
			throw Error("Incomplete batch: " + JSON.stringify(job));
		if (thumbnail)
			for (const row of rows) {
				const image = await sharp(join(folder, row.id + ".webp")).metadata();
				if (
					image.format !== "webp" ||
					image.width !== 512 ||
					image.height !== Math.round((row.height * 512) / row.width)
				)
					throw Error("Unexpected thumbnail: " + row.id);
			}
		const items = (await client.jobs.list({ limit: 200 })).items.filter(
			(item) => item.parentId === id,
		);
		if (
			thumbnail &&
			(items.length !== rows.length ||
				items.some((item) => item.status !== "completed"))
		)
			throw Error("Incomplete thumbnail job history");
		const timed = items.length ? items : [job];
		const timing = key + (items.length ? ".child" : ".batch");
		report.add(
			timing,
			"retries",
			[timed.filter((item) => item.attemptCount > 1).length],
			set,
		);
		const complete = timed.filter(
			(item) => item.startedAt && item.finishedAt && item.attemptCount <= 1,
		);
		report.add(timing, "missing", [timed.length - complete.length], set);
		if (complete.length) {
			report.add(
				timing + ".wait",
				"ms",
				complete.map((item) => Number(item.startedAt) - Number(item.createdAt)),
				set,
			);
			report.add(
				timing + ".run",
				"ms",
				complete.map(
					(item) => Number(item.finishedAt) - Number(item.startedAt),
				),
				set,
			);
			report.add(
				timing + ".total",
				"ms",
				complete.map(
					(item) => Number(item.finishedAt) - Number(item.createdAt),
				),
				set,
			);
		}
		report.add(key, "images/s", [(rows.length * 1000) / elapsed], set);
	}
}
