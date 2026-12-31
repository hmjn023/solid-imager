import { web } from "@e2e-dev/web";
import { defineConfig, server } from "e2e";

export default defineConfig({
	tests: "src/tests/e2e/*.gallery.e2e.ts",
	expect: { timeout: 15_000 },
	actionTimeout: 10_000,
	retries: 0,
	workers: 1,
	services: {
		gallery: server({
			executable: "bun",
			args: ({ port }) => [
				"x",
				"vite",
				"dev",
				"--config",
				"src/tests/e2e/ui-gallery/vite.config.ts",
				"--host",
				"127.0.0.1",
				"--port",
				String(port),
				"--strictPort",
			],
		}),
	},
	targets: [
		{
			name: "gallery",
			engine: web({
				app: { service: "gallery" },
				viewport: { width: 1440, height: 900 },
			}),
		},
	],
});
