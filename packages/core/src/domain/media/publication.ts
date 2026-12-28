import "../../ark.config";
import { generationOutput } from "../generation-presets/generation";
import { type } from "arktype";
import { addMediaRequestSchema } from "./schemas";
import { uploadMediaRequestSchema } from "./upload-schemas";

export const savedDownloadRegistration = addMediaRequestSchema.pick(
	"filePath",
	"createdAt",
	"description",
	"sourceUrls",
);

const claim = type({
	workId: "string.uuid",
	claimToken: "string.uuid",
	attempt: "1 <= number.integer <= 9007199254740991",
});

const generationPublication = type({
	runId: "string.uuid",
	output: generationOutput,
});
export type GenerationPublication = typeof generationPublication.infer;

/** Only the fields needed to resume registration or recover the producer checkpoint. */
export const publicationIntentSchema = uploadMediaRequestSchema
	.pick("description", "sourceUrl")
	.merge({ kind: "'upload'", "generation?": generationPublication })
	.or(claim.merge({ kind: "'import_upload'" }))
	.or(
		claim.merge({
			kind: "'downloadImage'",
			savedDownload: savedDownloadRegistration,
		}),
	);
export type PublicationIntent = typeof publicationIntentSchema.infer;

/** After publication, an interrupted reservation can resume without another client submission. */
export function uploadCheckpoint(savedUploadPath: string) {
	return { savedUploadPath, retrySubmission: true, awaitingFile: false };
}
