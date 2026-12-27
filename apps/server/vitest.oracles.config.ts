import { defineConfig } from "vitest/config";
import integration from "./vitest.integration.config";

// Run oracle-gaps from the workspace root so owners may span server, backend and db.
export default defineConfig({
	test: {
		...integration.test,
		globalSetup: ["apps/server/src/tests/global-integration.ts"],
		setupFiles: ["apps/server/src/tests/setup-integration.ts"],
		include: ["apps/server/src/tests/integration/**/*.oracle.test.ts"],
	},
});
