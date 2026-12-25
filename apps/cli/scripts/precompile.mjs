import path from "node:path";
import { fileURLToPath } from "node:url";
import { precompile } from "@ark/aot/unplugin";
import { build } from "esbuild";

const cliRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);

await build({
	absWorkingDir: cliRoot,
	entryPoints: ["src/index.ts"],
	bundle: true,
	format: "esm",
	platform: "node",
	target: "esnext",
	outfile: "dist/imager-cli.mjs",
	// Keep dynamic node/bun builtins and optional native modules external if referenced.
	packages: "bundle",
	plugins: [precompile.esbuild()],
	banner: {
		js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
	},
});
