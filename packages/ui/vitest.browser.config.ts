import tailwindcss from "@tailwindcss/vite";
import { launch } from "@e2e-dev/core";
import { web, type WebScreen } from "@e2e-dev/web/engine";
import { preview } from "@vitest/browser-preview";
import type { BrowserProviderOption } from "vitest/node";
import solidPlugin from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

let screen: WebScreen | undefined;
// Vitest supplies in-frame locators. e2e owns Chromium and its lifetime.
function chromiumProvider(): BrowserProviderOption {
	const provider = preview();
	return {
		...provider,
		providerFactory(project) {
			const frame = provider.providerFactory(project);
			let context: AsyncDisposable | undefined;
			return {
				name: frame.name,
				initScripts: frame.initScripts,
				supportsParallelism: false,
				getCommandsContext: (id) => frame.getCommandsContext(id),
				async openPage(_id, url) {
					await context?.[Symbol.asyncDispose]();
					const browser = await launch(
						web({
							app: { url: new URL(url).origin },
							viewport: { width: 1440, height: 900 },
						}),
					);
					context = browser;
					screen = browser.screen;
					await browser.screen.navigate(url);
				},
				async close() {
					await context?.[Symbol.asyncDispose]();
					context = undefined;
					screen = undefined;
					await frame.close();
				},
			};
		},
	};
}

export default defineConfig({
	// Concurrent Vite optimizers must never replace each other's dependency cache.
	cacheDir: process.env.UI_BROWSER_SHARD
		? `node_modules/.vite-browser-${process.env.UI_BROWSER_SHARD}`
		: undefined,
	plugins: [solidPlugin(), tailwindcss()],
	optimizeDeps: {
		exclude: ["@ui-sdk/core"],
		include: [
			"@solid-primitives/event-listener",
			"@solid-primitives/media",
			"@solid-primitives/resize-observer",
			"@solid-primitives/scheduled",
			"@solid-primitives/set",
			"@tanstack/solid-hotkeys",
			"@tanstack/solid-query",
			"@tanstack/virtual-core",
			"arktype",
		],
	},
	resolve: {
		tsconfigPaths: true,
		dedupe: ["solid-js", "@solidjs/web"],
	},
	test: {
		attachmentsDir: "./test-results/browser",
		// Keep vite-plugin-solid from selecting jsdom for Vitest's Node preflight.
		environment: "node",
		include: ["src/**/*.browser.test.tsx"],
		setupFiles: ["./src/tests/browser.setup.ts"],
		browser: {
			enabled: true,
			provider: chromiumProvider(),
			commands: {
				async activateButton(_context, name: string) {
					if (!screen) throw Error("No active browser");
					await screen
						.frameLocator("iframe")
						.getByRole("button", { name, exact: true })
						.click();
				},
			},
			headless: false,
			screenshotFailures: false,
			instances: [{ browser: "chromium" }],
		},
	},
});
