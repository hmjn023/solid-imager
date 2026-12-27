import {
	mkdtemp,
	mkdir,
	writeFile,
	readdir,
	symlink,
	rm,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect, vi } from "vitest";
import { deleteSourceThumbnails } from "@solid-imager/backend/jobs/thumbnails";

const storage = vi.hoisted(() => ({ thumbnailDir: "" }));
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: { getConfigService: () => ({ getConfig: () => ({ storage }) }) },
}));

it("clears both thumbnail sizes without traversing links or deleting unrelated files", async () => {
	const root = await mkdtemp(join(tmpdir(), "source-cleanup-"));
	storage.thumbnailDir = root;
	try {
		const id = crypto.randomUUID();
		const dir = join(root, id);
		const small = join(dir, "256");
		const other = join(root, crypto.randomUUID());
		const image = crypto.randomUUID() + ".webp";
		await mkdir(small, { recursive: true });
		await mkdir(other);
		for (const folder of [dir, small, other])
			await writeFile(join(folder, image), "");
		await writeFile(join(dir, "keep.webp"), "");
		await deleteSourceThumbnails(id);
		expect((await readdir(dir)).sort()).toEqual(["256", "keep.webp"]);
		expect(await readdir(small)).toEqual([]);
		const alias = crypto.randomUUID();
		await symlink(other, join(root, alias), "junction");
		await deleteSourceThumbnails(alias);
		await expect(deleteSourceThumbnails("..")).rejects.toThrow();
		expect(await readdir(other)).toEqual([image]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
