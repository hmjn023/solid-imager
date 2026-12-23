import * as ark from "../../validation";
import { addMediaRequestSchema } from "./schemas";
import { uploadMediaRequestSchema } from "./upload-schemas";

export const savedDownloadRegistration = addMediaRequestSchema.pick({
	filePath: true,
	createdAt: true,
	description: true,
	sourceUrls: true,
});

const claim = ark.object({
	workId: ark.uuid(),
	claimToken: ark.uuid(),
	attempt: ark.number().int().positive(),
});

/** Only the fields needed to resume registration or recover the producer checkpoint. */
export const publicationIntentSchema = ark.discriminatedUnion("kind", [
	uploadMediaRequestSchema
		.pick({ description: true, sourceUrl: true })
		.extend({ kind: ark.literal("upload") }),
	claim.extend({ kind: ark.literal("import_upload") }),
	claim.extend({
		kind: ark.literal("downloadImage"),
		savedDownload: savedDownloadRegistration,
	}),
]);
export type PublicationIntent = ark.Output<typeof publicationIntentSchema>;

/** After publication, an interrupted reservation can resume without another client submission. */
export function uploadCheckpoint(savedUploadPath: string) {
	return { savedUploadPath, retrySubmission: true, awaitingFile: false };
}
