import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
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
};
const search =
	process.env.SOLID_IMAGER_VERIFY_SEARCH === "1" ||
	process.env.SOLID_IMAGER_VERIFY_ALL_MODELS === "1";
const ai = search || process.env.SOLID_IMAGER_VERIFY_AI === "1";
const options = {
	cwd: home,
	env,
	timeout: ai ? 1230000 : 110000,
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
	let ranking: unknown;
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
				...(ai && {
					SOLID_IMAGER_VERIFY_AI: "1",
					SOLID_IMAGER_VERIFY_SEARCH: search ? "1" : "0",
					SOLID_IMAGER_VERIFY_ALL_MODELS:
						process.env.SOLID_IMAGER_VERIFY_ALL_MODELS,
					ORT_DYLIB_PATH: join(home, "no-system-runtime.so"),
					...(phase === "read" && {
						HF_HUB_OFFLINE: "1",
						HTTPS_PROXY: "http://127.0.0.1:1",
						NO_PROXY: "localhost,127.0.0.1",
					}),
				}),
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
		if (cef) {
			const bin = join(app, "bin");
			assert(statSync(join(bin, "libcef.so")).isFile());
			for (const entry of readdirSync(bin, { withFileTypes: true })) {
				if (entry.isSymbolicLink()) statSync(join(bin, entry.name));
			}
		}
		const report: unknown = await Bun.file(result).json();
		assert(typeof report === "object" && report !== null && "phase" in report);
		assert.equal(report.phase, phase);
		assert("edits" in report && report.edits === true);
		assert("workflows" in report && report.workflows === true);
		if (search) {
			assert("search" in report && report.search);
			if (phase === "write") ranking = report.search;
			else assert.deepEqual(report.search, ranking);
		}
		if (phase === "write") {
			assert(
				"jobs" in report && report.jobs && typeof report.jobs === "object",
			);
			assert(
				"failedThumbnails" in report.jobs && report.jobs.failedThumbnails === 2,
			);
			assert(
				"completedThumbnails" in report.jobs &&
					report.jobs.completedThumbnails === 2,
			);
			if (ai)
				assert(
					"cancelledCcip" in report.jobs &&
						typeof report.jobs.cancelledCcip === "number" &&
						report.jobs.cancelledCcip > 0,
				);
		}
		assert(
			"url" in report && report.url === "views://mainview/index.html#/manager",
		);
		assert("sources" in report && report.sources === 1);
		assert("projectId" in report && typeof report.projectId === "string");
		if (phase === "write") projectId = report.projectId;
		else assert.equal(report.projectId, projectId);
		assert("mediaId" in report && typeof report.mediaId === "string");
		assert("imageWidth" in report && report.imageWidth === 960);
		assert(
			"thumbnailWidth" in report &&
				(report.thumbnailWidth === 256 || report.thumbnailWidth === 512),
		);
		if (phase === "write") mediaId = report.mediaId;
		else assert.equal(report.mediaId, mediaId);
		console.log("PASS", phase, report);
	}
} finally {
	rmSync(home, { recursive: true, force: true });
}
