import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		tsconfigPaths: true,
	},
	test: {
		environment: "node",
		isolate: false,
		globals: true,
		passWithNoTests: true,
	},
});
