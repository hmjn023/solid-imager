import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
	root: import.meta.dirname,
	resolve: {
		alias: {
			"#desktop-host": path.resolve(import.meta.dirname, "src/browser-host.ts"),
			"~": path.resolve(import.meta.dirname, "src"),
		},
	},
	test: { environment: "node", include: ["src/**/*.test.ts"] },
});
