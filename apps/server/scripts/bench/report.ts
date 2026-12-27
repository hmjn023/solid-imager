import "@solid-imager/core/ark-config";
import { execFileSync } from "node:child_process";
import { cpus, totalmem, release } from "node:os";
import {
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
} from "@solid-imager/core/search";
import { isSafeRecord, jsonValueSchema } from "@solid-imager/core/primitives";
import { type } from "arktype";
import { join, resolve } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";

export const JOB_POLL_INTERVAL_MS = 10;

const metrics = type({ "+": "ignore", "[string]": "number" }).narrow(
	isSafeRecord,
);
const conditions = type({ "+": "ignore", "[string]": jsonValueSchema }).narrow(
	isSafeRecord,
);
const summary = type({
	valid: "boolean",
	conditions,
	metrics,
});
export function quantiles(values: number[]) {
	if (!values.length) throw Error("No samples");
	const sorted = values.toSorted((a, b) => a - b);
	const at = (p: number) => sorted[Math.ceil(p * sorted.length) - 1];
	return {
		p50: at(0.5),
		...(sorted.length >= 20 ? { p95: at(0.95) } : {}),
		...(sorted.length >= 100 ? { p99: at(0.99) } : {}),
	};
}

export const memoryPlan = (smoke: boolean) => ({
	warmup: smoke ? 1 : 5,
	step: smoke ? 1 : 10,
	cycles: smoke ? 2 : 100,
	contexts: 3,
	viewport: "1440x900",
	motion: "reduce",
	settleMs: 500,
	forcedGC: true,
});
export class Report {
	readonly dir = resolve(
		"test-results/bench",
		new Date().toISOString().replaceAll(":", "-") + "-" + process.pid,
	);
	readonly samples: {
		key: string;
		unit: string;
		values: number[];
		set: number;
	}[] = [];
	readonly conditions;
	constructor(
		readonly smoke: boolean,
		suite: string,
		size: number,
		seed: number,
		engine: string,
		readonly seconds = 30,
		readonly signal = new AbortController().signal,
		readonly runtime?: "bun" | "aot",
	) {
		const batches = ["jobs", "import", "embedding", "tagging", "all"].includes(
			suite,
		);
		this.conditions = {
			version: 2,
			suite,
			size: batches && suite !== "all" ? (smoke ? 4 : 300) : size,
			seed,
			engine,
			smoke,
			...(batches
				? {
						batchSize: smoke ? 4 : 100,
						workers: 1,
						pollIntervalMs: JOB_POLL_INTERVAL_MS,
					}
				: {}),
			...(suite === "embedding"
				? {
						model: EMBEDDING_GEMMA_MODEL,
						modelVersion: EMBEDDING_GEMMA_VERSION,
						provider: "cpu",
					}
				: {}),
			...(suite === "tagging"
				? { model: "pixai-tagger-v0.9", provider: "cpu" }
				: {}),
			...(suite === "api" || suite === "all"
				? { concurrency: [1, 4, 16], secondsPerSet: smoke ? 0 : seconds }
				: {}),
			platform: process.platform,
			arch: process.arch,
			os: release(),
			cpu: cpus()[0]?.model,
			cores: cpus().length,
			memory: totalmem(),
			bun: Bun.version,
			build: runtime ? "prebuilt" : "production",
			browser: "",
			...(suite === "memory" ? memoryPlan(smoke) : {}),
			...(suite === "web" || suite === "desktop-spa" || suite === "all"
				? { viewport: "1440x900", motion: "reduce", contexts: smoke ? 1 : 30 }
				: {}),
			databaseVersion: "",
		};
	}
	add(key: string, unit: string, values: number[], set = 1) {
		if (!values.every(Number.isFinite)) throw Error("Invalid metric " + key);
		this.signal.throwIfAborted();
		this.samples.push({ key, unit, values, set });
	}
	async save(valid: boolean) {
		await mkdir(this.dir, { recursive: true });
		const git = (...args: string[]) => {
			try {
				return execFileSync("git", args, {
					encoding: "utf8",
					stdio: ["ignore", "pipe", "ignore"],
				}).trim();
			} catch {
				return null;
			}
		};
		const manifest = {
			conditions: this.conditions,
			runtime: this.runtime ?? "bun",
			commit: git("rev-parse", "HEAD"),
			dirty: git("status", "--porcelain") !== "",
			valid,
		};
		const sets: Record<string, number[]> = {};
		const details = this.samples.map((sample) => {
			const { values, key, unit, set } = sample;
			const stats: Record<string, number> = values.length
				? quantiles(values)
				: {};
			for (const [stat, value] of Object.entries(stats)) {
				const id = [key, unit, stat].join(" ");
				(sets[id] ??= []).push(value);
			}
			return { key, unit, set, count: values.length, ...stats };
		});
		const result = Object.fromEntries(
			Object.entries(sets).map(([key, values]) => [key, quantiles(values).p50]),
		);
		const md =
			[
				"# " +
					this.conditions.suite +
					" (" +
					(valid ? "OK" : "INVALID") +
					(this.smoke ? ", smoke" : "") +
					")",
				"",
				"| Metric | Median across sets |",
				"|---|---:|",
				...Object.entries(result).map(
					([key, value]) => "| " + key + " | " + value.toFixed(3) + " |",
				),
			].join("\n") + "\n";
		for (const [name, body] of Object.entries({
			"manifest.json": JSON.stringify(manifest, null, 2),
			"samples.jsonl":
				this.samples.map((s) => JSON.stringify(s)).join("\n") + "\n",
			"summary.json": JSON.stringify(
				{ ...manifest, metrics: result, details },
				null,
				2,
			),
			"summary.md": md,
		}))
			await writeFile(join(this.dir, name), body);
		console.log(md, this.dir);
	}
}

export function difference(
	base: typeof summary.infer,
	candidate: typeof summary.infer,
) {
	if (
		!Object.keys(base.metrics).length ||
		!base.valid ||
		!candidate.valid ||
		base.conditions.smoke ||
		candidate.conditions.smoke ||
		!isDeepStrictEqual(base.conditions, candidate.conditions)
	)
		throw Error("Invalid, smoke or incompatible runs");
	const lines = [];
	for (const key of new Set([
		...Object.keys(base.metrics),
		...Object.keys(candidate.metrics),
	])) {
		const a = base.metrics[key],
			b = candidate.metrics[key];
		if (a === undefined || b === undefined)
			throw Error("Missing metric: " + key);
		const delta = b - a;
		const higher = / (req\/s|images\/s|fps) /.test(key);
		const worse = higher ? delta < 0 : delta > 0;
		lines.push(
			[
				key,
				a.toFixed(3),
				b.toFixed(3),
				delta.toFixed(3),
				a ? ((delta / Math.abs(a)) * 100).toFixed(2) + "%" : "—",
				delta === 0 || / (attempts|px) /.test(key)
					? ""
					: worse
						? "slower"
						: "better",
			].join("\t"),
		);
	}
	return lines.join("\n");
}

export async function compare(a: string, b: string) {
	const load = async (dir: string) =>
		summary.assert(
			JSON.parse(await readFile(resolve(dir, "summary.json"), "utf8")),
		);
	console.log(
		"metric\tbase\tcandidate\tdelta\tchange\tdirection\n" +
			difference(await load(a), await load(b)),
	);
}
