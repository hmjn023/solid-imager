import { z } from "zod";

const downloadMetadataSchema = z.object({
	description: z.string().optional(),
	title: z.string().optional(),
	width: z.number().optional(),
	height: z.number().optional(),
	dateEpoch: z.number().optional(),
	// Older in-flight jobs checkpointed the date as YYYYMMDD.
	upload_date: z.string().optional(),
});

const downloadOutputsSchema = z.array(
	z.object({
		filePath: z.string(),
		targetPath: z.string(),
		metadata: downloadMetadataSchema,
		identity: z.string().optional(),
		publishedIdentity: z.string().optional(),
		stageId: z.uuid().optional(),
	}),
);

export type DownloadOutput = z.infer<typeof downloadOutputsSchema>[number];

export const videoCheckpointSchema = z.object({
	downloadOutputs: downloadOutputsSchema.optional(),
	nextOutput: z.number().int().nonnegative().default(0),
	videoSet: z.string().optional(),
	videoCount: z.number().int().positive().optional(),
});
