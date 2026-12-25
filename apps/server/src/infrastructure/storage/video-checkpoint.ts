import "@solid-imager/core/ark-config";
import { type } from "arktype";

const downloadMetadataSchema = type({
	"description?": "string",
	"title?": "string",
	"width?": "number",
	"height?": "number",
	"dateEpoch?": "number",
	// Older in-flight jobs checkpointed the date as YYYYMMDD.
	"upload_date?": "string",
});

const downloadOutputsSchema = type({
	filePath: "string",
	targetPath: "string",
	metadata: downloadMetadataSchema,
	"identity?": "string",
	"publishedIdentity?": "string",
	"stageId?": "string.uuid",
}).array();

export type DownloadOutput = (typeof downloadOutputsSchema.infer)[number];

export const videoCheckpointSchema = type({
	"downloadOutputs?": downloadOutputsSchema,
	nextOutput: "0 <= number.integer <= 9007199254740991 = 0",
	"videoSet?": "string",
	"videoCount?": "1 <= number.integer <= 9007199254740991",
});
