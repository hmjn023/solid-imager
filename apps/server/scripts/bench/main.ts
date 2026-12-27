import { parseArgs } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRepositories, type DrizzleExecutor } from "@solid-imager/db";
import { dataset, seedDatabase, withDatabase } from "./data";
import { measureSearch } from "./search";
import { Report, compare } from "./report";
import { assertSafeRuntimeDir } from "../isolated-runtime";
import { measureJobs } from "./jobs";
import { measureMemory } from "./memory";
import { measureWeb } from "./web";
import { serve, type BenchmarkPostgres } from "./server";
import { localPostgres } from "./postgres";

const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const)
	process.once(signal, () => controller.abort());
const basic = ["db", "api", "web", "jobs"];
const suites = [
	...basic,
	"all",
	"desktop-spa",
	"memory",
	"vector",
	"embedding",
	"tagging",
	"import",
];
const { positionals, values } = parseArgs({
	args: process.argv.slice(2),
	allowPositionals: true,
	options: {
		prebuilt: { type: "string" },
		size: { type: "string" },
		seed: { type: "string", default: "42" },
		seconds: { type: "string" },
		smoke: { type: "boolean", default: false },
		postgres: { type: "boolean", default: false },
	},
});
async function main() {
	const [suite, a, b] = positionals;
	if (suite === "compare" && positionals.length === 3) return compare(a, b);
	if (!suites.includes(suite) || positionals.length !== 1)
		throw Error(
			"bench " +
				suites.join("|") +
				" [--prebuilt bun|aot] [--smoke] [--size N] [--seed N] [--seconds N] [--postgres] or compare BASE CANDIDATE",
		);
	const runtime = values.prebuilt;
	if (
		runtime !== undefined &&
		((runtime !== "bun" && runtime !== "aot") ||
			suite === "db" ||
			suite === "vector")
	)
		throw Error("--prebuilt bun|aot requires a server benchmark");
	if (values.postgres && !["db", "vector", "api"].includes(suite))
		throw Error("--postgres requires db, vector or api");
	const seconds = Number(values.seconds ?? 30);
	if (
		values.seconds !== undefined &&
		(!["api", "all"].includes(suite) ||
			values.smoke ||
			!Number.isInteger(seconds) ||
			seconds < 1 ||
			seconds > 300)
	)
		throw Error(
			"--seconds requires api or all without --smoke and an integer from 1 to 300",
		);
	if (
		values.size !== undefined &&
		["jobs", "import", "tagging", "embedding"].includes(suite)
	)
		throw Error("Job batch sizes are fixed, omit --size");
	const size = Number(values.size ?? (values.smoke ? 1000 : 10000)),
		seed = Number(values.seed);
	if (
		!Number.isInteger(size) ||
		size < 100 ||
		size > 100000 ||
		!Number.isInteger(seed) ||
		seed < 0 ||
		seed > 0xffffffff
	)
		throw Error("size 100..100000, seed uint32");
	const report = new Report(
		values.smoke,
		suite,
		size,
		seed,
		values.postgres ? "postgres-bun-sql" : "pglite",
		seconds,
		controller.signal,
		runtime,
	);
	let valid = false;
	try {
		for (const target of suite === "all" ? basic : [suite]) {
			controller.signal.throwIfAborted();
			const dir = await mkdtemp(join(tmpdir(), "solid-bench-"));
			try {
				console.log("Benchmark", target);
				const batch = ["jobs", "tagging", "embedding", "import"].includes(
					target,
				);
				const data = batch
					? dataset(values.smoke ? 4 : 300, seed, values.smoke ? 1 : 3)
					: dataset(size, seed);
				if (target === "db" || target === "vector") {
					const run = async (db: DrizzleExecutor) => {
						if (target === "vector") {
							const { measureVector } = await import("./vector");
							return measureVector(report, db, data);
						}
						const media = createRepositories(() => db, console).media;
						await measureSearch(report, data, (params, id) =>
							id ? media.search(id, params) : media.globalSearch(params),
						);
					};
					if (values.postgres)
						await localPostgres(dir, async (db, version) => {
							report.conditions.databaseVersion = version;
							await seedDatabase(db, dir, data, "none");
							await run(db);
						});
					else await withDatabase(dir, data, "none", run);
				} else {
					const runServer = (postgres?: BenchmarkPostgres) =>
						serve(
							postgres ? join(dir, "runtime") : dir,
							data,
							target,
							runtime,
							controller.signal,
							async (client, url, pid) => {
								if (batch)
									return measureJobs(report, client, data, dir, target);
								if (target === "api")
									return measureSearch(
										report,
										data,
										(params, sourceId) =>
											client.media.search({ params, sourceId }),
										true,
									);
								if (target === "memory")
									return measureMemory(report, url, data, pid);
								await measureWeb(report, url, data);
							},
							postgres,
						);
					if (values.postgres)
						await localPostgres(dir, async (db, version, connection) => {
							report.conditions.databaseVersion = version;
							await runServer({ db, ...connection });
						});
					else await runServer();
				}
			} finally {
				assertSafeRuntimeDir(dir, tmpdir());
				await rm(dir, { recursive: true, force: true });
			}
		}
		controller.signal.throwIfAborted();
		valid = true;
	} finally {
		await report.save(valid);
	}
}
await main();
