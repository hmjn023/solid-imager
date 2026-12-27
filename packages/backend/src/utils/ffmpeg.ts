/**
 * FFmpeg utility module
 * Provides configured fluent-ffmpeg instance with ffmpeg-static binary path
 */

import ffmpeg from "fluent-ffmpeg";
import { logger } from "../logger";

let ffmpegPath: string | null = null;
let isInitialized = false;
let resolvePromise: Promise<string | null> | null = null;

/** Bind desktop processing to the packaged binaries before starting any workers. */
export function configureVideoTools(encoder: string, probe: string) {
	ffmpeg.setFfmpegPath(encoder);
	ffmpeg.setFfprobePath(probe);
	ffmpegPath = encoder;
	resolvePromise = Promise.resolve(encoder);
	isInitialized = true;
}

/**
 * Resolve and cache the ffmpeg binary path.
 * Tries ffmpeg-static first, then falls back to system ffmpeg.
 */
export async function resolveFfmpegPath(): Promise<string | null> {
	if (resolvePromise) return resolvePromise;

	resolvePromise = (async () => {
		const { existsSync } = await import("node:fs");

		try {
			const staticPath = (await import("ffmpeg-static")).default;
			if (staticPath && existsSync(staticPath)) {
				ffmpegPath = staticPath;
				return ffmpegPath;
			}
		} catch (_e) {
			// ffmpeg-static not available
		}

		try {
			const { execFileSync } = await import("node:child_process");
			execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
			ffmpegPath = "ffmpeg";
			return ffmpegPath;
		} catch (_e) {
			logger.error({ err: _e }, "Failed to resolve ffmpeg path");
			ffmpegPath = null;
			return null;
		}
	})();

	return resolvePromise;
}

/**
 * Check if ffmpeg is available
 */
export async function checkFfmpegAvailable(): Promise<boolean> {
	await resolveFfmpegPath();
	return ffmpegPath !== null;
}

/**
 * Get configured ffmpeg instance.
 * Must call checkFfmpegAvailable() first to resolve the path.
 */
export function getFfmpeg() {
	if (!isInitialized) {
		if (ffmpegPath) {
			ffmpeg.setFfmpegPath(ffmpegPath);
		}
		isInitialized = true;
	}
	return ffmpeg;
}

export { ffmpegPath };
