/** Image processing operations supplied by the infrastructure layer. */
export type IImageProcessor = {
	generateThumbnail(
		mediaPath: string,
		outputPath: string,
		size: number,
		quality: number,
	): Promise<void>;

	extractMetadata(
		mediaPath: string,
		strict?: boolean,
	): Promise<{
		tags: { name: string; type: "positive" | "negative" }[];
		prompt: unknown;
		workflow: unknown;
	}>;

	getDimensions(mediaPath: string): Promise<{ width: number; height: number }>;
};
