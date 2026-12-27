import type { AppContractClient } from "@solid-imager/core/contract";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFolderRegistration } from "./folder";

let directory: string;
beforeEach(async () => {
	directory = await mkdtemp(join(tmpdir(), "desktop-folder-"));
});
afterEach(async () => {
	await rm(directory, { recursive: true, force: true });
});
function setup() {
	const select = vi.fn<() => Promise<string[]>>();
	const sources = {
		list: vi.fn<AppContractClient["sources"]["list"]>().mockResolvedValue([]),
		create: vi.fn<AppContractClient["sources"]["create"]>(),
	};
	return { select, sources, add: createFolderRegistration(sources, select) };
}

describe("native folder registration", () => {
	it("uses only the selected directory and rejects a duplicate reached via a link", async () => {
		const { select, sources, add } = setup();
		const alias = join(directory, "alias");
		await symlink(directory, alias);
		select.mockResolvedValue([alias]);
		expect(await add()).toBe("added");
		const source = sources.create.mock.calls[0][0];
		expect(source).toEqual({
			type: "local",
			name: basename(directory),
			description: null,
			connectionInfo: { path: directory },
		});
		sources.list.mockResolvedValue([
			{ ...source, type: "local", connectionInfo: { path: directory } },
		]);
		expect(await add()).toBe("existing");
		expect(sources.create).toHaveBeenCalledOnce();
	});
	it("does not register a cancelled selection, a file or a relative path", async () => {
		const { select, sources, add } = setup();
		const file = join(directory, "image.png");
		await writeFile(file, "");
		select
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([file])
			.mockResolvedValueOnce(["relative"]);
		expect(await add()).toBe("cancelled");
		expect(await add()).toBe("failed");
		expect(await add()).toBe("failed");
		expect(sources.create).not.toHaveBeenCalled();
	});
	it("serializes requests and permits retry after failure", async () => {
		const { select, sources, add } = setup();
		const pending = Promise.withResolvers<string[]>();
		select.mockReturnValueOnce(pending.promise).mockResolvedValue([directory]);
		const first = add();
		expect(await add()).toBe("cancelled");
		expect(select).toHaveBeenCalledOnce();
		pending.reject(new Error("dialog unavailable"));
		expect(await first).toBe("failed");
		expect(await add()).toBe("added");
		expect(sources.create).toHaveBeenCalledOnce();
	});
});
