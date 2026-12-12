import { availableParallelism } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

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
		maxWorkers: Math.min(4, availableParallelism()),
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
