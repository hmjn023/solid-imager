import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: { tsconfigPaths: true },
	test: { environment: "node", isolate: false, include: ["src/**/*.test.ts"] },
});
