import { availableParallelism, totalmem } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

const cpus = availableParallelism();
const memory = Math.min(totalmem(), process.constrainedMemory() || Infinity);
// Six workers used ~5.3 GiB in Vitest alone. Leave room for CLI subprocesses.
const workerLimit =
	!process.env.CI && cpus >= 8 && memory >= 16 * 2 ** 30 ? 6 : 4;

export default defineConfig({
	test: {
		name: "server-integration",
		alias: {
			"~": path.resolve(import.meta.dirname, "./src"),
		},
		environment: "node",
		globals: true,
		globalSetup: ["./src/tests/global-integration.ts"],
		setupFiles: ["./src/tests/setup-integration.ts"],
		include: ["src/tests/integration/**/*.test.ts"],
		exclude: ["node_modules/**"],
		// Keep a separate worker and database per file. Bound concurrent WASM heaps.
		maxWorkers: Math.min(workerLimit, cpus),
		sequence: {
			groupOrder: 1,
			hooks: "stack",
		},
		pool: "threads",
		env: {
			DB_HOST: "pglite",
		},
	},
});
