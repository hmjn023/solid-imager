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
import fs from "node:fs/promises";
import { resolveSafePath } from "@solid-imager/backend/storage/server-media-storage";
import { join, parse, relative } from "node:path";
import { it, expect, vi } from "vitest";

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

it("resolves descendants of the filesystem root and still rejects sibling paths", async () => {
	const { LocalDriver } = await import("@solid-imager/backend/storage/local");
	const dir = await mkdtemp(join(tmpdir(), "driver-root-"));
	try {
		const root = parse(dir).root;
		const driver = new LocalDriver({ path: root });
		await writeFile(join(dir, "sample.png"), "image");
		const entry = relative(root, dir);
		expect((await driver.list(entry)).map((item) => item.path)).toEqual([
			join(entry, "sample.png"),
		]);
		expect(resolveSafePath(root, entry)).toBe(dir);
		expect(() => resolveSafePath(dir, "../sibling/file")).toThrow(
			"Invalid path",
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it.each(["EPERM", "EXDEV", "EOPNOTSUPP"])(
	"moves without clobbering when links fail with %s",
	async (code) => {
		const dir = await mkdtemp(join(tmpdir(), "move-copy-"));
		const link = vi
			.spyOn(fs, "link")
			.mockRejectedValue(Object.assign(new Error("no links"), { code }));
		try {
			const from = join(dir, "a.png"),
				to = join(dir, "b.png");
			await writeFile(from, "original");
			await writeFile(to, "existing");
			await expect(
				ServerMediaStorage.moveFile(dir, "a.png", "b.png"),
			).rejects.toMatchObject({ code: "EEXIST" });
			expect(await readFile(to, "utf8")).toBe("existing");
			const unlink = vi
				.spyOn(fs, "unlink")
				.mockRejectedValueOnce(new Error("busy"));
			try {
				await expect(
					ServerMediaStorage.moveFile(dir, "a.png", "sub/a.png"),
				).rejects.toThrow("busy");
			} finally {
				unlink.mockRestore();
			}
			expect(await readFile(from, "utf8")).toBe("original");
			await expect(fs.stat(join(dir, "sub/a.png"))).rejects.toMatchObject({
				code: "ENOENT",
			});
			await ServerMediaStorage.moveFile(dir, "a.png", "sub/a.png");
			expect(await readFile(join(dir, "sub/a.png"), "utf8")).toBe("original");
			await expect(fs.stat(from)).rejects.toMatchObject({ code: "ENOENT" });
		} finally {
			link.mockRestore();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it.each(["source", "destination"])(
	"preserves an atomic save at the %s during a move",
	async (side) => {
		const dir = await mkdtemp(join(tmpdir(), "move-editor-"));
		const from = join(dir, "a.png"),
			to = join(dir, "b.png"),
			draft = join(dir, "draft");
		const rename = fs.rename;
		const spy = vi.spyOn(fs, "rename").mockImplementationOnce(async (a, b) => {
			await rename(draft, side === "source" ? from : to);
			await rename(a, b);
		});
		try {
			await writeFile(from, "original");
			await writeFile(draft, "edited");
			await expect(
				ServerMediaStorage.moveFile(dir, "a.png", "b.png"),
			).rejects.toThrow("changed");
			expect(await readFile(from, "utf8")).toBe(
				side === "source" ? "edited" : "original",
			);
			if (side === "destination")
				expect(await readFile(to, "utf8")).toBe("edited");
			else await expect(fs.stat(to)).rejects.toMatchObject({ code: "ENOENT" });
		} finally {
			spy.mockRestore();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it("never publishes an editor save made before the first link", async () => {
	const dir = await mkdtemp(join(tmpdir(), "move-before-"));
	const from = join(dir, "a.png"),
		to = join(dir, "b.png"),
		draft = join(dir, "draft");
	const link = fs.link;
	const spy = vi.spyOn(fs, "link").mockImplementationOnce(async (a, b) => {
		await fs.rename(draft, from);
		await link(a, b);
	});
	try {
		await writeFile(from, "original");
		await writeFile(draft, "edited");
		await expect(
			ServerMediaStorage.moveFile(dir, "a.png", "b.png"),
		).rejects.toThrow("changed");
		expect(await readFile(from, "utf8")).toBe("edited");
		await expect(fs.stat(to)).rejects.toMatchObject({ code: "ENOENT" });
	} finally {
		spy.mockRestore();
		await rm(dir, { recursive: true, force: true });
	}
});

it("does not mistake a replacement for the file opened for exclusive copy", async () => {
	const dir = await mkdtemp(join(tmpdir(), "move-during-"));
	const from = join(dir, "a.png"),
		to = join(dir, "b.png"),
		draft = join(dir, "draft");
	await writeFile(from, "original");
	await writeFile(draft, "edited");
	const link = vi
		.spyOn(fs, "link")
		.mockRejectedValue(
			Object.assign(new Error("cross device"), { code: "EXDEV" }),
		);
	const open = fs.open;
	const spy = vi.spyOn(fs, "open").mockImplementation(async (...args) => {
		const handle = await open(...args);
		if (args[0] === to) await fs.rename(draft, to);
		return handle;
	});
	try {
		await expect(
			ServerMediaStorage.moveFile(dir, "a.png", "b.png"),
		).rejects.toThrow("changed");
		expect(await readFile(from, "utf8")).toBe("original");
		expect(await readFile(to, "utf8")).toBe("edited");
	} finally {
		spy.mockRestore();
		link.mockRestore();
		await rm(dir, { recursive: true, force: true });
	}
});
