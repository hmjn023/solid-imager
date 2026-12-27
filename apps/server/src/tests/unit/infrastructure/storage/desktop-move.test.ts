import { ServerMediaStorage } from "@solid-imager/backend/storage/server-media-storage";
import {
	mkdtemp,
	mkdir,
	writeFile,
	readFile,
	symlink,
	rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";

it("keeps moves inside the source and never replaces existing media", async () => {
	const dir = await mkdtemp(join(tmpdir(), "desktop-move-"));
	try {
		const root = join(dir, "library");
		await mkdir(root);
		await writeFile(join(root, "a.png"), "original");
		await writeFile(join(root, "b.png"), "existing");
		await symlink(dir, join(root, "outside"));
		for (const to of ["b.png", "outside/new/a.png", "../a.png"])
			await expect(
				ServerMediaStorage.moveFile(root, "a.png", to),
			).rejects.toThrow();
		expect(await readFile(join(root, "b.png"), "utf8")).toBe("existing");
		await ServerMediaStorage.moveFile(root, "a.png", "one/two/a.png");
		expect(await readFile(join(root, "one/two/a.png"), "utf8")).toBe(
			"original",
		);
		await expect(readFile(join(root, "a.png"))).rejects.toMatchObject({
			code: "ENOENT",
		});
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("never deletes a non-empty directory by default or follows linked directories", async () => {
	const { LocalDriver } = await import("@solid-imager/backend/storage/local");
	const dir = await mkdtemp(join(tmpdir(), "desktop-folder-"));
	try {
		const root = join(dir, "library");
		await mkdir(root);
		const driver = new LocalDriver({ path: root });
		await driver.createDirectory("album");
		await writeFile(join(root, "album", "item.png"), "original");
		await symlink(dir, join(root, "outside"));
		await expect(driver.removeDirectory("album")).rejects.toThrow();
		await expect(driver.removeDirectory("")).rejects.toThrow();
		await expect(driver.createDirectory("outside/other")).rejects.toThrow();
		await expect(
			driver.renameDirectory("album", "outside/album"),
		).rejects.toThrow();
		await expect(driver.list("outside")).rejects.toThrow();
		expect(await readFile(join(root, "album", "item.png"), "utf8")).toBe(
			"original",
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
