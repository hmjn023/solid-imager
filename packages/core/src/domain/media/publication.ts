import { z } from "zod";
import { addMediaRequestSchema } from "./schemas";
import { uploadMediaRequestSchema } from "./upload-schemas";

export const savedDownloadRegistration = addMediaRequestSchema.pick({
	filePath: true,
	createdAt: true,
	description: true,
	sourceUrls: true,
});

const claim = z.object({
	workId: z.uuid(),
	claimToken: z.uuid(),
	attempt: z.number().int().positive(),
});

/** Only the fields needed to resume registration or recover the producer checkpoint. */
export const publicationIntentSchema = z.discriminatedUnion("kind", [
	uploadMediaRequestSchema
		.pick({ description: true, sourceUrl: true })
		.extend({ kind: z.literal("upload") }),
	claim.extend({ kind: z.literal("import_upload") }),
	claim.extend({
		kind: z.literal("downloadImage"),
		savedDownload: savedDownloadRegistration,
	}),
]);
export type PublicationIntent = z.infer<typeof publicationIntentSchema>;

/** After publication, an interrupted reservation can resume without another client submission. */
export function uploadCheckpoint(savedUploadPath: string) {
	return { savedUploadPath, retrySubmission: true, awaitingFile: false };
}
