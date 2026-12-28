import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { stageCommon } from "./stage-common";

const { output, stage } = stageCommon(join(import.meta.dir, "../.runtime"));

const web = join(output, "../web");
rmSync(web, { recursive: true, force: true });
cpSync(join(import.meta.dir, "../../server/.output/desktop"), web, {
	recursive: true,
});

// Nitro leaves these Node packages external. Resolve transitive dependencies
// from their actual parents, including fluent-ffmpeg's older async version.
const staged = new Map<string, string>();
function stageTree(name: string, from: string) {
	const manifest = require.resolve(name + "/package.json", { paths: [from] });
	const previous = staged.get(name);
	if (previous === manifest) return;
	if (previous) throw new Error("Conflicting runtime versions of " + name);
	staged.set(name, manifest);
	const root = stage(name, from);
	for (const dependency of Object.keys(require(manifest).dependencies ?? {}))
		stageTree(dependency, root);
}
for (const name of ["fluent-ffmpeg", "tar-stream"])
	stageTree(name, join(import.meta.dir, "../../server"));

// Copy first: Bun can hard-link dependencies into its shared cache and skip
// ffprobe's chmod postinstall. Only change permissions on our packaged files.
const video = join(output, "../_libs/video");
rmSync(video, { recursive: true, force: true });
const encoder = dirname(require.resolve("ffmpeg-static/package.json"));
const inspector = dirname(
	require.resolve("@ffprobe-installer/linux-x64/package.json"),
);
for (const file of ["ffmpeg.LICENSE", "ffmpeg.README"])
	cpSync(join(encoder, file), join(video, file));
cpSync(join(inspector, "package.json"), join(video, "ffprobe-package.json"));
cpSync(join(inspector, "ffprobe"), join(video, "ffprobe"));
for (const binary of [
	join(web, "server/_libs/ffmpeg"),
	join(video, "ffprobe"),
]) {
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
