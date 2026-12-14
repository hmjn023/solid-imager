import type { JobOutput } from "@solid-imager/core/jobs";
import type {
	CcipFeatureResponse,
	TaggingResponse,
} from "@solid-imager/core/tagging";

/** Provides tag inference and CCIP feature extraction and distance calculations. */
export interface ITaggingService {
	isServiceAvailable(): Promise<boolean>;
	getTags(imageBuffer: ArrayBuffer): Promise<TaggingResponse>;
	getTagsForMedia(
		mediaSourceId: string,
		mediaId: string,
		options?: {
			skipCache?: boolean;
			cacheOnly?: boolean | "completed";
			output?: JobOutput;
		},
	): Promise<TaggingResponse | null>;
	getCcipFeature(imageBuffer: ArrayBuffer): Promise<CcipFeatureResponse>;
	getCcipFeatureForMedia(
		mediaSourceId: string,
		mediaId: string,
	): Promise<CcipFeatureResponse>;
	getCcipDifference(feature1: number[], feature2: number[]): Promise<number>;
	getCcipDistances(
		feature: number[],
		candidates: number[][],
	): Promise<number[]>;
}
