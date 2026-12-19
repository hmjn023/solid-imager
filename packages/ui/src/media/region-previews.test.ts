import type {
	MediaRegion,
	DetectAndCropResponse,
} from "@solid-imager/core/tagging";
import { createRoot, createSignal, flush } from "solid-js";
import { expect, it, vi } from "vitest";
import { createRegionPreviews } from "./region-previews";

type CharacterCrop = DetectAndCropResponse["detections"][number];
function row(id: string, revision = 1, width = 1): MediaRegion {
	return {
		id,
		mediaId: "source",
		revision,
		box: { x: 0, y: 0, width, height: 1 },
		stale: false,
	} as MediaRegion;
}
const image = { imageBase64: "preview" } as CharacterCrop;

it("limits concurrent renders and reuses pending and completed crops across metadata revisions", async () => {
	const pending = Promise.withResolvers<CharacterCrop>();
	const render = vi.fn(() => pending.promise);
	const [rows, setRows] = createSignal([row("a"), row("b"), row("c")]);
	const { preview, dispose } = createRoot((dispose) => ({
		preview: createRegionPreviews(rows, () => false, render),
		dispose,
	}));
	try {
		flush();
		expect(render).toHaveBeenCalledTimes(2);
		setRows([row("a", 2), row("b"), row("c", 2)]);
		flush();
		pending.resolve(image);
		await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(3));
		flush();
		expect(render).toHaveBeenLastCalledWith(
			expect.objectContaining({ id: "c", revision: 2 }),
		);
		expect(preview("a")).toBe(image);
		setRows([row("a", 3)]);
		flush();
		expect(render).toHaveBeenCalledTimes(3);
		setRows([row("a", 4, 0.5)]);
		flush();
		expect(render).toHaveBeenCalledTimes(4);
	} finally {
		dispose();
	}
});

it("keeps failures until retry and ignores late responses for replaced boxes", async () => {
	const late = Promise.withResolvers<CharacterCrop>();
	const render = vi
		.fn(async () => image)
		.mockImplementationOnce(() => late.promise)
		.mockRejectedValueOnce(new Error("unavailable"));
	const [rows, setRows] = createSignal([row("a")]);
	const { preview, dispose } = createRoot((dispose) => ({
		preview: createRegionPreviews(rows, () => false, render),
		dispose,
	}));
	try {
		flush();
		setRows([row("a", 2, 0.5)]);
		flush();
		await vi.waitFor(() => {
			flush();
			expect(preview("a")).toBeNull();
		});
		late.resolve(image);
		await late.promise;
		setRows([row("a", 3, 0.5)]);
		flush();
		expect(render).toHaveBeenCalledTimes(2);
		expect(preview("a")).toBeNull();
		preview.retry("a");
		await vi.waitFor(() => {
			flush();
			expect(preview("a")).toBe(image);
		});
	} finally {
		dispose();
	}
});
