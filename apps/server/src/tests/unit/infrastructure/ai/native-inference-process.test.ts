import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { NativeInferenceProcess } from "@solid-imager/backend/ai/native-inference-process";

const fixture = vi.hoisted(() => ({ modulePath: "" }));
vi.mock("@solid-imager/backend/ai/dghs-imgutils-loader", () => ({
	resolveDghsImgutilsPath: () => fixture.modulePath,
}));

vi.mock("node:child_process", { spy: true });

it("restarts the standalone executable without passing a virtual module path", async () => {
	vi.stubGlobal("Bun", { isStandaloneExecutable: true });
	const stop = new Error("stop before starting the worker");
	vi.mocked(spawn).mockImplementationOnce(() => {
		throw stop;
	});
	try {
		await expect(
			new NativeInferenceProcess().call("offloadInferenceSessions"),
		).rejects.toBe(stop);
		expect(spawn).toHaveBeenLastCalledWith(
			process.execPath,
			["--inference-worker"],
			{ stdio: ["pipe", 2, "inherit", "pipe"] },
		);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("returns PNG bytes through the uncompiled inference worker", async () => {
	const directory = await mkdtemp(path.join(tmpdir(), "segmentation-worker-"));
	const worker = new NativeInferenceProcess();
	try {
		fixture.modulePath = path.join(directory, "native.cjs");
		await writeFile(
			fixture.modulePath,
			[
				'require("node:fs").writeSync(1, "native startup log\\n");',
				"exports.segmentRgbaWithIsnetis = () => [137, 80, 78, 71, 0, 128, 255];",
				"exports.offloadInferenceSessions = () => {};",
			].join("\n"),
		);
		await expect(worker.call("segmentPngBase64", "input.png")).resolves.toBe(
			"iVBORwCA/w==",
		);
	} finally {
		await worker.offload();
		await rm(directory, { recursive: true, force: true });
	}
});
