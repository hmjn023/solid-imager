import { expect, it, vi } from "vitest";
import {
	configureVideoTools,
	resolveFfmpegPath,
	getFfmpeg,
} from "@solid-imager/backend/utils/ffmpeg";
vi.mock("fluent-ffmpeg", () => ({
	default: { setFfmpegPath: vi.fn(), setFfprobePath: vi.fn() },
}));
it("uses the packaged encoder for ugoira and both packaged tools for thumbnails and dimensions", async () => {
	configureVideoTools("/bundle/ffmpeg", "/bundle/ffprobe");
	expect(await resolveFfmpegPath()).toBe("/bundle/ffmpeg");
	expect(getFfmpeg().setFfmpegPath).toHaveBeenCalledWith("/bundle/ffmpeg");
	expect(getFfmpeg().setFfprobePath).toHaveBeenCalledWith("/bundle/ffprobe");
});
