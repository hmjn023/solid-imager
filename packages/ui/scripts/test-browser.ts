/// <reference types="node" />
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";

const args = process.argv.slice(2);
// Explicit filters, watch mode and manual shards belong to one Vitest invocation.
const parallel = !args.length && availableParallelism() >= 2;
function run(shard: number): Promise<number> {
	const flags = shard ? ["--shard", `${shard}/2`] : args;
	const child = spawn(
		process.execPath,
		[
			fileURLToPath(
				new URL("./vitest.mjs", import.meta.resolve("vitest/package.json")),
			),
			"run",
			"--config",
			"vitest.browser.config.ts",
			...flags,
		],
		{
			stdio: "inherit",
			env: shard
				? { ...process.env, UI_BROWSER_SHARD: String(shard) }
				: process.env,
		},
	);
	return new Promise((resolve, reject) => {
		child.once("error", reject);
		child.once("exit", (code) => resolve(code ?? 1));
	});
}
const codes = await Promise.all((parallel ? [1, 2] : [0]).map(run));
process.exitCode = codes.find((code) => code !== 0) ?? 0;
