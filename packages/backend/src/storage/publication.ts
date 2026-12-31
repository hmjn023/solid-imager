import fs from "node:fs/promises";
import { onJobRejection } from "../db/job-effects";

/** Staging survives through the claim check. Never remove a replacement at the same path. */
export function trackPublishedLink(staged: string, destination: string) {
	onJobRejection(async () => {
		const [from, to] = await Promise.all([
			fs.stat(staged, { bigint: true }),
			fs.lstat(destination, { bigint: true }),
		]);
		if (from.ino !== 0n && from.dev === to.dev && from.ino === to.ino)
			await fs.unlink(destination);
	});
}

// Hard-link and rename preserve these fields, but change ctime and the link count.
export async function fileIdentity(file: string) {
	const stat = await fs
		.lstat(file, { bigint: true })
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code !== "ENOENT") throw error;
			return null;
		});
	if (!stat?.isFile() || stat.ino === 0n) return null;
	return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.birthtimeNs].join(
		":",
	);
}

// The watcher may receive our own write after registration has already queued
// processing. Share markers across server bundles and expire unobserved writes.
const slot = Symbol.for("solid-imager.publishedFiles");
const host: typeof process & { [slot]?: Map<string, { identity: string }> } =
	process;
const publishedFiles = (host[slot] ??= new Map<string, { identity: string }>());

export function rememberPublication(
	sourceId: string,
	filePath: string,
	identity: string,
) {
	const key = JSON.stringify([sourceId, filePath]);
	const marker = { identity };
	publishedFiles.set(key, marker);
	setTimeout(() => {
		if (publishedFiles.get(key) === marker) publishedFiles.delete(key);
	}, 60_000).unref();
}

export async function consumePublication(
	sourceId: string,
	filePath: string,
	absolutePath: string,
) {
	const key = JSON.stringify([sourceId, filePath]);
	const marker = publishedFiles.get(key);
	if (!marker) return false;
	publishedFiles.delete(key);
	return (await fileIdentity(absolutePath)) === marker.identity;
}
