import path from "node:path";
import { fileURLToPath } from "node:url";
import { precompile } from "@ark/aot/unplugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vite";
import solidPlugin from "@solidjs/vite-plugin";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const API_TARGET = process.env.VITE_API_URL || "http://192.168.1.150:3000";

export default defineConfig(({ mode }) => ({
	base: "./",
	optimizeDeps: { exclude: ["@ui-sdk/core"] },
	resolve: {
		alias: {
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
	build:
		mode === "electrobun"
			? {
					rolldownOptions: {
						input: path.resolve(__dirname, "electrobun.html"),
					},
				}
			: undefined,
	plugins: [
		tanstackRouter({
			target: "solid",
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
}));
