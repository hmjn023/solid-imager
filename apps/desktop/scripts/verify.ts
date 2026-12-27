import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const archive = join(
	import.meta.dir,
	"../artifacts/linux-x64-SolidImagerProbe-Setup.tar.gz",
);
const home = mkdtempSync(join(tmpdir(), "solid-imager-probe-"));
const env: NodeJS.ProcessEnv = {
	HOME: home,
	PATH: "/usr/bin:/bin",
	LANG: "C.UTF-8",
};
const options = { cwd: home, env, timeout: 60000, stdio: "inherit" as const };
try {
	execFileSync("tar", ["-xzf", archive], options);
	// Install without a display so the installer won't launch a second instance.
	execFileSync(join(home, "installer"), [], options);
	const launcher = join(
		home,
		".local/share/dev.solid-imager.probe/stable/app/bin/launcher",
	);
	const result = join(home, ".solid-imager-probe/result.json");
	for (const phase of ["write", "read"]) {
		rmSync(result, { force: true });
		execFileSync(launcher, [], {
			...options,
			env: {
				...env,
				DISPLAY: process.env.DISPLAY,
				XAUTHORITY: process.env.XAUTHORITY,
				WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
				XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
			},
		});
		const report: unknown = await Bun.file(result).json();
		assert(typeof report === "object" && report !== null && "phase" in report);
		assert.equal(report.phase, phase);
		console.log("PASS", phase, report);
	}
} finally {
	rmSync(home, { recursive: true, force: true });
}
