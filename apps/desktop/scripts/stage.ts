import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

// Keep WASM, extension archives and native libraries next to their JS loaders.
if (process.platform !== "linux" || process.arch !== "x64") {
	throw new Error("The probe currently packages Linux x64 (glibc) only.");
}
const output = join(import.meta.dir, "../.runtime/node_modules");
rmSync(output, { force: true, recursive: true });
function stage(name: string, from = import.meta.dir) {
	const root = dirname(
		require.resolve(name + "/package.json", { paths: [from] }),
	);
	cpSync(root, join(output, name), {
		recursive: true,
		dereference: true,
		filter: (path) => !path.startsWith(join(root, "node_modules")),
	});
	return root;
}
stage("@electric-sql/pglite");
stage("@electric-sql/pglite-pgvector");
const sharp = stage("sharp");
for (const name of ["@img/colour", "detect-libc", "semver"]) stage(name, sharp);
const binding = stage("@img/sharp-linux-x64", sharp);
stage("@img/sharp-libvips-linux-x64", binding);

// Ship the same ordered SQL migrations that the server applies.
const migrations = join(output, "../drizzle");
rmSync(migrations, { force: true, recursive: true });
cpSync(join(import.meta.dir, "../../server/drizzle"), migrations, {
	recursive: true,
	filter: (path) => !path.endsWith(".json"),
});

// The inference subprocess resolves its native binding beside the bundled Bun entry.
const worker = require.resolve("@solid-imager/backend/ai/inference-worker.cjs");
const native = dirname(
	require.resolve("dghs-imgutils-rs", { paths: [dirname(worker)] }),
);
cpSync(worker, join(output, "../inference-worker.cjs"));
for (const file of [
	"index.js",
	"package.json",
	"LICENSE",
	"dghs-imgutils-rs.linux-x64-gnu.node",
])
	cpSync(join(native, file), join(output, "../_libs/dghs-imgutils-rs", file));

// Copy first: Bun can hard-link dependencies into its shared cache and skip
// ffprobe's chmod postinstall. Only change permissions on our packaged files.
const video = join(output, "../_libs/video");
rmSync(video, { recursive: true, force: true });
const encoder = dirname(require.resolve("ffmpeg-static/package.json"));
const inspector = dirname(
	require.resolve("@ffprobe-installer/linux-x64/package.json"),
);
for (const file of ["ffmpeg", "ffmpeg.LICENSE", "ffmpeg.README"])
	cpSync(join(encoder, file), join(video, file));
cpSync(join(inspector, "package.json"), join(video, "ffprobe-package.json"));
cpSync(join(inspector, "ffprobe"), join(video, "ffprobe"));
for (const name of ["ffmpeg", "ffprobe"]) {
	const binary = join(video, name);
	chmodSync(binary, 0o755);
	execFileSync(binary, ["-version"]);
}

// Extract only the CPU runtime and its notices. No Python installation is needed.
const wheel = join(output, "../ort.whl");
const url =
	"https://files.pythonhosted.org/packages/96/eb/e6968f5e41aac3125f2ff5708855f09cb0b70d85ed3115b625b0b58305ba/onnxruntime-1.29.0-cp312-cp312-manylinux_2_28_x86_64.whl";
const digest =
	"2b80d8c7ec2cc7438e4da3760b88c24568cba72c9ace96d668800a6c79419acb";
const cached = Bun.file(wheel);
const bytes = (await cached.exists())
	? await cached.arrayBuffer()
	: await (async () => {
			const response = await fetch(url);
			if (!response.ok)
				throw new Error("ONNX Runtime download failed: " + response.status);
			return response.arrayBuffer();
		})();
if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== digest)
	throw new Error(
		"Invalid ONNX Runtime archive. Remove .runtime/ort.whl and rebuild.",
	);
if (!(await cached.exists())) await Bun.write(wheel, bytes);
const runtime = join(output, "../_libs/onnxruntime");
rmSync(runtime, { recursive: true, force: true });
execFileSync("unzip", [
	"-jq",
	wheel,
	"onnxruntime/capi/libonnxruntime.so.1.29.0",
	"onnxruntime/capi/libonnxruntime_providers_shared.so",
	"onnxruntime/LICENSE",
	"onnxruntime/ThirdPartyNotices.txt",
	"-d",
	runtime,
]);
