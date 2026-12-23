import * as ark from "@solid-imager/core/validation";

const downloadMetadataSchema = ark.object({
	description: ark.string().optional(),
	title: ark.string().optional(),
	width: ark.number().optional(),
	height: ark.number().optional(),
	dateEpoch: ark.number().optional(),
	// Older in-flight jobs checkpointed the date as YYYYMMDD.
	upload_date: ark.string().optional(),
});

const downloadOutputsSchema = ark.array(
	ark.object({
		filePath: ark.string(),
		targetPath: ark.string(),
		metadata: downloadMetadataSchema,
		identity: ark.string().optional(),
		publishedIdentity: ark.string().optional(),
		stageId: ark.uuid().optional(),
	}),
);

export type DownloadOutput = ark.Output<typeof downloadOutputsSchema>[number];

export const videoCheckpointSchema = ark.object({
	downloadOutputs: downloadOutputsSchema.optional(),
	nextOutput: ark.number().int().nonnegative().default(0),
	videoSet: ark.string().optional(),
	videoCount: ark.number().int().positive().optional(),
});
