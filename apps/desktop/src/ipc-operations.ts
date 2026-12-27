import type { AppContractClient } from "@solid-imager/core/contract";

// Only direct WebView requests belong here. The dispatcher still validates each input.
const procedures = {
	ai: [
		"ccipVectorStatus",
		"listRegions",
		"scanBatchCcipTargets",
		"scanBatchEmbeddingTargets",
		"scanBatchTaggingTargets",
		"startBatchCcipExtraction",
		"startBatchEmbeddingExtraction",
		"startBatchTagging",
		"startCcipExtraction",
		"startEmbeddingExtraction",
	],
	authors: ["list"],
	characters: ["list"],
	ips: ["list"],
	jobs: [
		"activeBatches",
		"badge",
		"cancel",
		"delete",
		"get",
		"list",
		"processing",
		"processingSummary",
		"retry",
		"retryProcessing",
		"targets",
		"types",
	],
	media: [
		"getDetails",
		"getRelated",
		"recordView",
		"search",
		"searchSemantic",
		"searchSimilar",
	],
	presets: ["list"],
	projects: ["create", "get", "list", "listForMedia"],
	searchSnapshots: ["capture", "get"],
	sources: ["delete", "list", "sync", "update"],
	tags: ["list"],
	thumbnails: ["generate"],
} as const satisfies {
	[K in keyof AppContractClient]?: readonly (keyof AppContractClient[K])[];
};

export type DesktopClient = Pick<AppContractClient, "health"> & {
	[K in keyof typeof procedures]: Pick<
		AppContractClient[K],
		(typeof procedures)[K][number] & keyof AppContractClient[K]
	>;
};

export const ipcOperations: ReadonlySet<string> = new Set([
	"health",
	...Object.entries(procedures).flatMap(([group, names]) =>
		names.map((name) => group + "." + name),
	),
]);
