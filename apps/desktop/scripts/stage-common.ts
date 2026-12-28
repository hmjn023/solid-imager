import { cpSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
// Keep WASM, extension archives and native libraries next to their JS loaders.
if (process.platform !== "linux" || process.arch !== "x64") {
	throw new Error("The probe currently packages Linux x64 (glibc) only.");
}
export function stageCommon(directory: string) {
	const output = join(directory, "node_modules");
	rmSync(output, { force: true, recursive: true });
	function stage(name: string, from = import.meta.dir) {
		const root = dirname(
			require.resolve(name + "/package.json", { paths: [from] }),
		);
		cpSync(root, join(output, name), {
			recursive: true,
			dereference: true,
			filter: (path) => !path.startsWith(join(root, "node_modules")),
		});
		return root;
	}
	stage("@electric-sql/pglite");
	stage("@electric-sql/pglite-pgvector");
	const sharp = stage("sharp");
	for (const name of ["@img/colour", "detect-libc", "semver"])
		stage(name, sharp);
	const binding = stage("@img/sharp-linux-x64", sharp);
	stage("@img/sharp-libvips-linux-x64", binding);

	// Ship the same ordered SQL migrations that the server applies.
	const migrations = join(output, "../drizzle");
	rmSync(migrations, { force: true, recursive: true });
	cpSync(join(import.meta.dir, "../../server/drizzle"), migrations, {
		recursive: true,
		filter: (path) => !path.endsWith(".json"),
	});

	return { output, stage };
}
