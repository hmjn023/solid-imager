import path from "node:path";
import { fileURLToPath } from "node:url";
import { precompile } from "@ark/aot/unplugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vite";
import solidPlugin from "@solidjs/vite-plugin";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const API_TARGET = process.env.VITE_API_URL || "http://192.168.1.150:3000";

export function desktopSpaConfig() {
	return defineConfig({
		base: "./",
		optimizeDeps: { exclude: ["@ui-sdk/core"] },
		resolve: {
			alias: {
				"#desktop-host": path.resolve(__dirname, "src/browser-host.ts"),
				"~": path.resolve(__dirname, "./src"),
			},
			dedupe: [
				"@tanstack/query-core",
				"@tanstack/solid-query",
				"@tanstack/solid-router",
				"solid-js",
				"@solidjs/web",
				"arktype",
			],
		},
		server: {
			proxy: {
				"/api": {
					target: API_TARGET,
					changeOrigin: true,
				},
			},
		},
		build: { rolldownOptions: { input: path.resolve("electrobun.html") } },
		plugins: [
			tanstackRouter({
				target: "solid",
				routesDirectory: path.resolve(__dirname, "src/routes"),
				generatedRouteTree: path.resolve(__dirname, "src/routeTree.gen.ts"),
				autoCodeSplitting: true,
			}),
			solidPlugin(),
			tailwindcss(),
			precompile.vite({ prune: false }),
		],
		define: {
			"import.meta.env.VITE_API_URL": JSON.stringify(
				process.env.VITE_API_URL || "http://192.168.1.150:3000",
			),
		},
	});
}
