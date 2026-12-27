import { afterEach, beforeEach, expect, it } from "vitest";
import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readlinkSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeObsoleteCefLinks } from "./cef-links";

function createBin() {
	const bin = mkdtempSync(join(tmpdir(), "cef-links-"));
	mkdirSync(join(bin, "cef"));
	return bin;
}

let bin: string;
beforeEach(() => {
	bin = createBin();
});
afterEach(() => rmSync(bin, { recursive: true, force: true }));

it("cleans the obsolete installer links after install or update", () => {
	for (const name of ["libEGL.so", "libGLESv2.so"]) {
		symlinkSync(`cef/${name}`, join(bin, name));
	}
	removeObsoleteCefLinks(bin);
	removeObsoleteCefLinks(bin);
	for (const name of ["libEGL.so", "libGLESv2.so"]) {
		expect(
			lstatSync(join(bin, name), { throwIfNoEntry: false }),
		).toBeUndefined();
	}
});

it("preserves bundled libraries and unrelated dangling links", () => {
	writeFileSync(join(bin, "cef/libEGL.so"), "bundled");
	symlinkSync("cef/libEGL.so", join(bin, "libEGL.so"));
	symlinkSync("custom/libGLESv2.so", join(bin, "libGLESv2.so"));
	symlinkSync("cef/libcef.so", join(bin, "libcef.so"));
	removeObsoleteCefLinks(bin);
	expect(readlinkSync(join(bin, "libEGL.so"))).toBe("cef/libEGL.so");
	expect(readlinkSync(join(bin, "libGLESv2.so"))).toBe("custom/libGLESv2.so");
	expect(readlinkSync(join(bin, "libcef.so"))).toBe("cef/libcef.so");
});
