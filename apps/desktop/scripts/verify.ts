import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cef =
	process.platform === "linux" && process.env.SOLID_IMAGER_CEF !== "0";
const archive = join(
	import.meta.dir,
	cef ? "../artifacts-cef" : "../artifacts",
	"linux-x64-SolidImagerProbe-Setup.tar.gz",
);
const home = mkdtempSync(join(tmpdir(), "solid-imager-probe-"));
const env: NodeJS.ProcessEnv = {
	PATH: "/usr/bin:/bin",
	LANG: "C.UTF-8",
	HOME: home,
	TMPDIR: tmpdir(),
};
const options = {
	cwd: home,
	env,
	timeout: 110000,
	stdio: "inherit" as const,
};
try {
	execFileSync("tar", ["-xzf", archive], options);
	// Install without a display so the installer won't launch a second instance.
	execFileSync(join(home, "installer"), [], {
		...options,
		env: { ...env, HOME: home },
	});
	const app = join(home, ".local/share/dev.solid-imager.probe/stable/app");
	const launcher = join(app, "bin/launcher");
	const build: unknown = await Bun.file(
		join(app, "Resources/build.json"),
	).json();
	assert(build && typeof build === "object" && "defaultRenderer" in build);
	assert.equal(build.defaultRenderer, cef ? "cef" : "native");
	const flags = "chromiumFlags" in build ? build.chromiumFlags : undefined;
	assert.equal(
		flags && typeof flags === "object" && "no-zygote" in flags
			? flags["no-zygote"]
			: false,
		cef,
	);
	assert.equal(
		flags && typeof flags === "object" && "disable-smooth-scrolling" in flags
			? flags["disable-smooth-scrolling"]
			: false,
		cef,
	);
	const result = join(home, ".solid-imager-probe/result.json");
	let mediaId: string | undefined;
	let projectId: string | undefined;
	let ipcProject: string | undefined;

	for (const phase of ["write", "read"]) {
		rmSync(result, { force: true });
		const run = spawnSync(launcher, [], {
			...options,
			stdio: ["inherit", "inherit", "pipe"],
			encoding: "utf8",
			maxBuffer: 16 * 1024 * 1024,
			env: {
				...env,
				SOLID_IMAGER_VERIFY: "1",
				SOLID_IMAGER_VERIFY_ROOT: home,
				XDG_CACHE_HOME: join(home, ".cache"),
				XDG_DATA_HOME: join(home, ".local/share"),
				XDG_CONFIG_HOME: join(home, ".config"),
				DISPLAY: process.env.DISPLAY,
				XAUTHORITY: process.env.XAUTHORITY,
				WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
				XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
			},
		});
		if (run.stderr) process.stderr.write(run.stderr);
		if (run.error) throw run.error;
		assert.equal(
			run.status,
			0,
			`Launcher failed during ${phase}: ${run.signal}`,
		);
		// A CEF helper can abort even when the launcher exits successfully.
		assert.doesNotMatch(run.stderr, /stack smashing detected/i);
		assert(existsSync(join(home, ".config/solid-imager/config.json")));
		assert(!existsSync(join(home, ".solid-imager-probe/config.json")));
		const report: unknown = await Bun.file(result).json();
		assert(report && typeof report === "object");
		assert("projectId" in report && typeof report.projectId === "string");
		if (phase === "write") projectId = report.projectId;
		else assert.equal(report.projectId, projectId);
		assert("mediaId" in report && typeof report.mediaId === "string");
		if (phase === "write") mediaId = report.mediaId;
		else assert.equal(report.mediaId, mediaId);
		assert("origin" in report && report.origin === "http://127.0.0.1:43182");
		assert("restored" in report && report.restored === (phase === "read"));
		assert("ipcProject" in report && typeof report.ipcProject === "string");
		if (phase === "write") ipcProject = report.ipcProject;
		else assert.equal(report.ipcProject, ipcProject);
		console.log("PASS", phase, report);
	}
} finally {
	rmSync(home, { recursive: true, force: true });
}
