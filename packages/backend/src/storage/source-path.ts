import path from "node:path";

// A filesystem root already ends in the separator. Relative paths also handle
// drive changes on Windows, where relative() can return an absolute path.
export function resolveSafePath(basePath: string, targetPath: string) {
	const resolved = path.resolve(basePath, targetPath);
	const relative = path.relative(basePath, resolved);
	if (
		relative === ".." ||
		relative.startsWith(".." + path.sep) ||
		path.isAbsolute(relative)
	)
		throw new Error("Invalid path: " + targetPath);
	return resolved;
}
