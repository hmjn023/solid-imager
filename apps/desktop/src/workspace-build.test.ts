import { execFileSync } from "node:child_process";
import {
	mkdtempSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("runs workspace builds without invoking Linux-only packaging", () => {
	const root = mkdtempSync(join(tmpdir(), "workspace-build-"));
	try {
		const manifest = JSON.parse(
			readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
		);
		const desktop = JSON.parse(
			readFileSync(new URL("../package.json", import.meta.url), "utf8"),
		);
		writeFileSync(
			join(root, "package.json"),
			JSON.stringify({
				name: "fixture",
				private: true,
				workspaces: manifest.workspaces,
				scripts: { build: manifest.scripts.build },
			}),
		);
		for (const [dir, name] of [
			["apps/desktop", desktop.name],
			["apps/server", "@solid-imager/server"],
			["packages/example", "@solid-imager/example"],
		]) {
			mkdirSync(join(root, dir), { recursive: true });
			writeFileSync(
				join(root, dir, "package.json"),
				JSON.stringify({
					name,
					private: true,
					scripts: {
						build: dir === "apps/desktop" ? "exit 1" : "echo built-" + name,
					},
				}),
			);
		}
		const output = execFileSync("bun", ["run", "build"], {
			cwd: root,
			encoding: "utf8",
			stdio: "pipe",
		});
		expect(output).toContain("built-@solid-imager/server");
		expect(output).toContain("built-@solid-imager/example");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
