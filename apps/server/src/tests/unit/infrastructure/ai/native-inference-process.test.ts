import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { NativeInferenceProcess } from "~/infrastructure/ai/native-inference-process";

const fixture = vi.hoisted(() => ({ modulePath: "" }));
vi.mock("~/infrastructure/ai/dghs-imgutils-loader", () => ({
	resolveDghsImgutilsPath: () => fixture.modulePath,
}));

it.each([false, true])(
	"returns PNG bytes through the inference worker (standalone: %s)",
	async (standalone) => {
		const directory = await mkdtemp(
			path.join(tmpdir(), "segmentation-worker-"),
		);
		const worker = new NativeInferenceProcess();
		try {
			if (standalone) vi.stubGlobal("Bun", { isStandaloneExecutable: true });
			fixture.modulePath = path.join(directory, "native.cjs");
			await writeFile(
				fixture.modulePath,
				[
					...(standalone
						? ['if (!process.versions.bun) throw Error("Expected Bun worker");']
						: []),
					'require("node:fs").writeSync(1, "native startup log\\n");',
					"exports.segmentRgbaWithIsnetis = () => [137, 80, 78, 71, 0, 128, 255];",
					"exports.offloadInferenceSessions = () => {};",
				].join("\n"),
			);
			await expect(worker.call("segmentPngBase64", "input.png")).resolves.toBe(
				"iVBORwCA/w==",
			);
		} finally {
			if (standalone) vi.unstubAllGlobals();
			await worker.offload();
			await rm(directory, { recursive: true, force: true });
		}
	},
);
