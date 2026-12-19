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
