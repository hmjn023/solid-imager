import { spawn } from "node:child_process";
import { open } from "node:fs/promises";
import { type Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { resolveFfmpegPath } from "../utils/ffmpeg";

export async function readPsdDimensions(path: string) {
	const file = await open(path, "r");
	try {
		const header = Buffer.alloc(26);
		const { bytesRead } = await file.read(header);
		const height = header.readUInt32BE(14);
		const width = header.readUInt32BE(18);
		if (
			bytesRead !== header.length ||
			header.toString("latin1", 0, 4) !== "8BPS" ||
			header.readUInt16BE(4) !== 1 ||
			!width ||
			!height ||
			width > 30000 ||
			height > 30000
		) {
			throw new Error("Invalid PSD header");
		}
		return { width, height };
	} finally {
		await file.close();
	}
}

// psd_pipe needs the packet size on non-seekable input. Decode only the saved
// composite and keep the original file descriptor pinned throughout the read.
export async function renderPsd(
	size: number,
	source: () => Readable,
	thumbnailSize?: number,
) {
	const binary = await resolveFfmpegPath();
	if (!binary) throw new Error("PSD previews require FFmpeg");
	if (size < 26 || size > 0x7fffffff) throw new Error("Invalid PSD size");
	const decoder = spawn(
		binary,
		[
			"-v",
			"error",
			"-max_pixels",
			"100000000",
			"-f",
			"psd_pipe",
			"-frame_size",
			String(size),
			"-i",
			"pipe:0",
			"-frames:v",
			"1",
			...(thumbnailSize
				? [
						"-vf",
						`scale='min(iw,${thumbnailSize})':'min(ih,${thumbnailSize})':force_original_aspect_ratio=decrease`,
					]
				: []),
			"-pix_fmt",
			"rgba",
			"-c:v",
			"png",
			"-f",
			"image2pipe",
			"pipe:1",
		],
		{ timeout: 60000, stdio: ["pipe", "pipe", "ignore"] },
	);
	try {
		const [png] = await Promise.all([
			buffer(decoder.stdout),
			new Promise<void>((resolve, reject) => {
				decoder.once("error", reject);
				decoder.once("close", (code) =>
					code === 0 ? resolve() : reject(new Error("PSD decode failed")),
				);
			}),
			pipeline(source(), decoder.stdin),
		]);
		if (!png.length) throw new Error("Missing PSD composite");
		return png;
	} finally {
		decoder.kill();
	}
}
