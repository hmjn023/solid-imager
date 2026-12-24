import "../../ark.config";
import { type } from "arktype";

/** Frame names are local archive entries, never paths or FFmpeg directives. */
const ugoiraFrameSchema = type({
	file: /^\d+\.(?:jpe?g|png|gif)$/i,
	delay: "1 <= number.integer <= 60000",
});

export const ugoiraMetadataSchema = type({
	frames: ugoiraFrameSchema
		.array()
		.atLeastLength(1)
		.atMostLength(10_000)
		.narrow((frames, ctx) => {
			// ArkType 3.0.11 probes narrow predicates with undefined during output JSON Schema generation.
			if (!Array.isArray(frames)) return false;
			if (new Set(frames.map(({ file }) => file)).size !== frames.length) {
				ctx.error({ message: "Ugoira frame filenames must be unique" });
			}
			if (frames.reduce((total, frame) => total + frame.delay, 0) > 3_600_000) {
				ctx.error({ message: "Ugoira duration must not exceed one hour" });
			}
			return true;
		}),
});

export type UgoiraMetadata = typeof ugoiraMetadataSchema.infer;
