import { lstatSync, readlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";

// Electrobun 2.0.8's Linux extractor recreates these links unconditionally
// on installation and update, even for CEF builds without separate ANGLE files.
export function removeObsoleteCefLinks(bin: string) {
	for (const name of ["libEGL.so", "libGLESv2.so"]) {
		const link = join(bin, name);
		const target = `cef/${name}`;
		try {
			if (
				lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() &&
				readlinkSync(link) === target &&
				!lstatSync(join(bin, target), { throwIfNoEntry: false })
			) {
				unlinkSync(link);
			}
		} catch (error) {
			// Another instance may have cleaned up first. A read-only install
			// can still run because this CEF does not load either file.
			if (!(
				error instanceof Error &&
				"code" in error &&
				error.code === "ENOENT"
			))
				console.warn("Could not clean up obsolete CEF link", link, error);
		}
	}
}
