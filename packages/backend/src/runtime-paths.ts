import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

function usesStandalonePaths() {
	return (
		Boolean(process.env.SOLID_IMAGER_DESKTOP_ORIGIN) ||
		(typeof Bun !== "undefined" && Bun.isStandaloneExecutable)
	);
}

function xdgDirectory(value: string | undefined, fallback: string) {
	const root =
		value && path.isAbsolute(value) ? value : path.join(homedir(), fallback);
	return path.join(root, "solid-imager");
}

// The container keeps its existing layout on a single persistent volume.
function instanceHome() {
	const root = process.env.SOLID_IMAGER_HOME;
	return root && path.isAbsolute(root) ? root : undefined;
}

export function resolveConfigPath() {
	if (process.env.CONFIG_PATH) return path.resolve(process.env.CONFIG_PATH);
	if (usesStandalonePaths()) {
		const root =
			instanceHome() ?? xdgDirectory(process.env.XDG_CONFIG_HOME, ".config");
		return path.join(root, "config.json");
	}
	const serverDir = path.resolve("apps/server");
	return path.join(
		fs.existsSync(serverDir) ? serverDir : process.cwd(),
		"config.json",
	);
}

export function resolvePgliteDirectory() {
	const configured = process.env.PGLITE_DATA_DIR;
	if (!usesStandalonePaths()) return configured || path.resolve(".data/pglite");
	if (configured?.startsWith("memory://")) return configured;
	const directory = configured?.replace(/^file:\/\//, "");
	if (directory && path.isAbsolute(directory)) return directory;
	const home = instanceHome();
	if (home) return path.resolve(home, directory || ".data/pglite");
	const root = xdgDirectory(process.env.XDG_DATA_HOME, ".local/share");
	return path.resolve(root, directory || "pglite");
}

export function resolveThumbnailDirectory(directory: string) {
	if (!usesStandalonePaths() || path.isAbsolute(directory)) return directory;
	const home = instanceHome();
	if (home) return path.resolve(home, directory);
	const root = xdgDirectory(process.env.XDG_CACHE_HOME, ".cache");
	// Older config files already contain the workspace default.
	return path.resolve(
		root,
		path.normalize(directory) === path.normalize(".cache/thumbnails")
			? "thumbnails"
			: directory,
	);
}
