import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

const IGNORED_PACKAGE_DIRS = new Set([
	".cache",
	"dist",
	"playwright-report",
	"test-results",
]);

function sortedNames(directory: string) {
	return readdirSync(directory).sort((a, b) => a.localeCompare(b));
}

function digestFiles(root: string, files: string[], inputs = false) {
	const hash = createHash("sha256");
	const visit = (file: string) => {
		const absolute = path.join(root, file);
		// dotenv may link to a shared input. A cached bundle must be
		// self-contained and cannot refer back to the original runtime.
		const stats = inputs ? statSync(absolute) : lstatSync(absolute);
		if (stats.isDirectory()) {
			for (const child of sortedNames(absolute)) {
				if (
					inputs &&
					(child === "node_modules" ||
						(file === path.join("apps", "server", "src") &&
							child === "routeTree.gen.ts") ||
						(path.dirname(file) === "packages" &&
							IGNORED_PACKAGE_DIRS.has(child)))
				)
					continue;
				visit(path.join(file, child));
			}
			return;
		}
		if (!stats.isFile()) throw new Error(`Unsupported cache file: ${file}`);
		hash.update(file).update("\0").update(String(stats.mode)).update("\0");
		hash.update(createHash("sha256").update(readFileSync(absolute)).digest());
	};
	for (const file of files) {
		if (existsSync(path.join(root, file))) visit(file);
	}
	return hash.digest("hex");
}

function buildKey(appRoot: string, environment: Record<string, string>) {
	const root = path.resolve(appRoot, "../..");
	const files = [
		"bun.lock",
		"aube-lock.yaml",
		"package.json",
		"tsconfig.json",
		"tsconfig.base.json",
		"patches",
		"packages",
		// Tailwind scans the entire src tree (including spec files) for classes.
		path.join("apps", "server", "src"),
		"apps/server/server",
		"apps/server/public",
		"apps/server/scripts",
		"apps/server/drizzle",
	];
	for (const dir of [root, appRoot]) {
		for (const name of sortedNames(dir)) {
			if (
				name.startsWith(".env") ||
				(dir === appRoot &&
					/^(?:package\.json|tsconfig\.json|\w+\.config\.[cm]?[jt]s)$/.test(
						name,
					))
			) {
				files.push(path.relative(root, path.join(dir, name)));
			}
		}
		// Nitro copies these files verbatim, including locally rebuilt native binaries.
		const native = path.join(dir, "node_modules/dghs-imgutils-rs");
		if (existsSync(native)) {
			for (const name of sortedNames(native)) {
				if (
					name === "package.json" ||
					name === "index.js" ||
					name.endsWith(".node")
				)
					files.push(path.relative(root, path.join(native, name)));
			}
		}
		for (const asset of [
			"ffmpeg-static/ffmpeg",
			"@scalar/api-reference/dist/browser/standalone.js",
			"@electric-sql/pglite/dist/pglite.data",
			"@electric-sql/pglite/dist/pglite.wasm",
			"@electric-sql/pglite-pgvector/dist/vector.tar.gz",
		])
			files.push(path.relative(root, path.join(dir, "node_modules", asset)));
	}
	const variables = Object.keys(environment)
		.filter(
			(key) =>
				/^(?:VITE_|NITRO_|NODE_ENV$|DEV_STARTUP_)/.test(key) &&
				key !== "NITRO_PORT",
		)
		.sort((a, b) => a.localeCompare(b))
		.map((key) => [key, environment[key]]);
	return createHash("sha256")
		.update(
			JSON.stringify([
				root,
				process.platform,
				process.arch,
				process.version,
				process.versions.bun,
				variables,
			]),
		)
		.update(digestFiles(root, files, true))
		.digest("hex");
}

type BuildOptions = {
	appRoot: string;
	outputDir: string;
	environment: Record<string, string>;
	build: () => Promise<void>;
};

export async function ensureProductionBuild({
	appRoot,
	outputDir,
	environment,
	build,
}: BuildOptions) {
	if (environment.CI || environment.E2E_FRESH === "1") return build();
	const cache = path.join(appRoot, "node_modules/.cache/e2e-build");
	let key: string;
	try {
		key = buildKey(appRoot, environment);
	} catch (error) {
		console.warn("Skipping E2E build cache", error);
		return build();
	}

	const entry = path.join(cache, key);
	if (existsSync(entry)) {
		try {
			// Verify the private copy, so eviction by another run cannot change
			// the bundle after verification. Never share mutable runtime state.
			cpSync(path.join(entry, "output"), outputDir, { recursive: true });
			if (
				digestFiles(outputDir, ["."]) ===
				readFileSync(path.join(entry, "digest"), "utf8")
			) {
				console.info("E2E production build cache hit");
				return;
			}
		} catch (error) {
			console.warn("Could not restore E2E build cache", error);
		}
		rmSync(outputDir, { recursive: true, force: true });
	}

	await build();
	try {
		// Avoid publishing a build if sources changed while Vite was running.
		if (key !== buildKey(appRoot, environment)) return;
		mkdirSync(cache, { recursive: true });
		const stage = mkdtempSync(path.join(cache, ".publish-"));
		try {
			writeFileSync(path.join(stage, "digest"), digestFiles(outputDir, ["."]));
			cpSync(outputDir, path.join(stage, "output"), { recursive: true });
			if (existsSync(entry)) rmSync(entry, { recursive: true, force: true });
			renameSync(stage, entry);
			// Bound disk usage to one completed bundle per checkout.
			for (const name of readdirSync(cache)) {
				if (name !== key && /^[a-f0-9]{64}$/.test(name))
					rmSync(path.join(cache, name), { recursive: true, force: true });
			}
		} finally {
			rmSync(stage, { recursive: true, force: true });
		}
	} catch (error) {
		console.warn("Could not save E2E build cache", error);
	}
}
