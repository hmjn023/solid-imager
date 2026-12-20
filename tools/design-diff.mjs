import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [ref, file = "DESIGN.md"] = process.argv.slice(2);
const base =
	ref ??
	(spawnSync("git", [
		"show-ref",
		"--verify",
		"--quiet",
		"refs/remotes/origin/develop",
	]).status === 0
		? "origin/develop"
		: "develop");

function compare() {
	const revision = execFileSync(
		"git",
		["rev-parse", "--verify", "--end-of-options", base + "^{commit}"],
		{ encoding: "utf8" },
	).trim();
	const before = execFileSync("git", ["show", revision + ":DESIGN.md"]);
	const folder = mkdtempSync(join(tmpdir(), "solid-imager-design-"));
	try {
		const path = join(folder, "DESIGN.md");
		writeFileSync(path, before);
		console.error(
			"Comparing DESIGN.md from",
			base,
			revision.slice(0, 12),
			"with",
			file,
		);
		const result = spawnSync("bun", ["run", "designmd", "diff", path, file], {
			stdio: "inherit",
		});
		if (result.error) throw result.error;
		return result.status ?? 2;
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

try {
	process.exitCode = compare();
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 2;
}
