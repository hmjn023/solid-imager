import { precompile } from "@ark/aot/unplugin";
import path from "node:path";
import { build, defineConfig, type Plugin } from "vite";
import solidPlugin from "@solidjs/vite-plugin";

const extensionRoot = import.meta.dirname;
const resolve = {
	alias: {
		"@ext": path.resolve(extensionRoot, "src"),
	},
};

function standaloneContentScripts(mode: string): Plugin {
	return {
		name: "xtracter-standalone-content-scripts",
		apply: "build",
		async closeBundle() {
			// Manifest content scripts are classic scripts and cannot load shared ESM chunks.
			for (const [name, entry, globalName] of [
				["content", "src/content/index.ts", "XtracterContent"],
				[
					"pixiv-browser",
					"src/content/pixiv-browser.ts",
					"XtracterPixivBrowser",
				],
				[
					"twitter-network",
					"src/content/twitter-network.ts",
					"XtracterTwitterNetwork",
				],
			]) {
				await build({
					configFile: false,
					root: extensionRoot,
					mode,
					publicDir: false,
					plugins: [precompile.vite({ prune: false })],
					resolve,
					build: {
						outDir: "dist",
						emptyOutDir: false,
						lib: {
							entry: path.resolve(extensionRoot, entry),
							name: globalName,
							formats: ["iife"],
							fileName: () => `${name}.js`,
						},
					},
				});
			}
		},
	};
}

export default defineConfig(({ mode }) => ({
	plugins: [
		solidPlugin(),
		precompile.vite({ prune: false }),
		standaloneContentScripts(mode),
	],
	build: {
		outDir: "dist",
		emptyOutDir: true,
		rolldownOptions: {
			input: {
				popup: path.resolve(extensionRoot, "src/popup/index.html"),
				background: path.resolve(extensionRoot, "src/background/index.ts"),
			},
			output: {
				entryFileNames: "[name].js",
				chunkFileNames: "[name].js",
				assetFileNames: "[name].[ext]",
			},
		},
	},
	resolve,
}));
