import * as ark from "../../validation";

import { mcpConfigSchema, mcpConfigUpdateSchema } from "./mcp";

const DEFAULT_JOBS_CONCURRENCY = 3;
const DEFAULT_JOBS_POLL_INTERVAL = 1000;
const MIN_JOBS_CONCURRENCY = 1;
const MIN_JOBS_POLL_INTERVAL = 100;
const DEFAULT_AUTO_TAGGING = false;
const DEFAULT_AUTO_CCIP_EXTRACTION = false;

export const JobsConfigSchema = ark.object({
	concurrency: ark
		.number()
		.min(MIN_JOBS_CONCURRENCY)
		.default(DEFAULT_JOBS_CONCURRENCY),
	aiConcurrency: ark.number().min(MIN_JOBS_CONCURRENCY).default(1),
	pollIntervalMs: ark
		.number()
		.min(MIN_JOBS_POLL_INTERVAL)
		.default(DEFAULT_JOBS_POLL_INTERVAL),
	enableAutoTagging: ark.boolean().default(DEFAULT_AUTO_TAGGING),
	enableAutoCcipExtraction: ark.boolean().default(DEFAULT_AUTO_CCIP_EXTRACTION),
	enableAutoEmbeddingExtraction: ark.boolean().default(false),
});

const DEFAULT_JOBS_CONFIG = {
	concurrency: DEFAULT_JOBS_CONCURRENCY,
	aiConcurrency: 1,
	pollIntervalMs: DEFAULT_JOBS_POLL_INTERVAL,
	enableAutoTagging: DEFAULT_AUTO_TAGGING,
	enableAutoCcipExtraction: DEFAULT_AUTO_CCIP_EXTRACTION,
	enableAutoEmbeddingExtraction: false,
} as const;

const DEFAULT_AI_BASE_URL = "";
const DEFAULT_AI_TIMEOUT = 120_000;
const MIN_AI_TIMEOUT = 1000;

export const AI_PROVIDER_VALUES = [
	"auto",
	"cpu",
	"cuda",
	"tensorrt",
	"directml",
	"intel_gpu",
	"intel_npu",
	"amd_gpu",
	"amd_npu",
	"openvino",
] as const;

export const AiProviderSchema = ark.enum(AI_PROVIDER_VALUES);
export type AiProvider = ark.Output<typeof AiProviderSchema>;

const DEFAULT_AI_PROVIDER: AiProvider = "auto";

export const AiConfigSchema = ark.object({
	baseUrl: ark.string().default(DEFAULT_AI_BASE_URL),
	timeoutMs: ark.number().min(MIN_AI_TIMEOUT).default(DEFAULT_AI_TIMEOUT),
	provider: AiProviderSchema.default(DEFAULT_AI_PROVIDER),
	device: ark.string().trim().max(64).optional(),
});

export type AiConfig = ark.Output<typeof AiConfigSchema>;

const DEFAULT_AI_CONFIG = {
	baseUrl: DEFAULT_AI_BASE_URL,
	timeoutMs: DEFAULT_AI_TIMEOUT,
	provider: DEFAULT_AI_PROVIDER,
} as const;

const DEFAULT_DOWNLOAD_RATE_LIMIT_ENABLED = true;
const DEFAULT_DOWNLOAD_REQUEST_INTERVAL_MS = 1_000;
const MAX_DOWNLOAD_REQUEST_INTERVAL_MS = 60_000;

export const DownloadsConfigSchema = ark.object({
	rateLimitEnabled: ark.boolean().default(DEFAULT_DOWNLOAD_RATE_LIMIT_ENABLED),
	requestIntervalMs: ark
		.number()
		.min(0)
		.max(MAX_DOWNLOAD_REQUEST_INTERVAL_MS)
		.default(DEFAULT_DOWNLOAD_REQUEST_INTERVAL_MS),
});

const DEFAULT_DOWNLOADS_CONFIG = {
	rateLimitEnabled: DEFAULT_DOWNLOAD_RATE_LIMIT_ENABLED,
	requestIntervalMs: DEFAULT_DOWNLOAD_REQUEST_INTERVAL_MS,
} as const;

const DEFAULT_THUMB_DIR = ".cache/thumbnails";
const DEFAULT_THUMB_SIZE = 512;
const DEFAULT_THUMB_QUALITY = 80;
const MIN_THUMB_SIZE = 64;
const MAX_THUMB_SIZE = 4096;
const MIN_THUMB_QUALITY = 1;
const MAX_THUMB_QUALITY = 100;

export const StorageConfigSchema = ark.object({
	thumbnailDir: ark.string().default(DEFAULT_THUMB_DIR),
	thumbnailSize: ark
		.number()
		.min(MIN_THUMB_SIZE)
		.max(MAX_THUMB_SIZE)
		.default(DEFAULT_THUMB_SIZE),
	thumbnailQuality: ark
		.number()
		.min(MIN_THUMB_QUALITY)
		.max(MAX_THUMB_QUALITY)
		.default(DEFAULT_THUMB_QUALITY),
});

const DEFAULT_STORAGE_CONFIG = {
	thumbnailDir: DEFAULT_THUMB_DIR,
	thumbnailSize: DEFAULT_THUMB_SIZE,
	thumbnailQuality: DEFAULT_THUMB_QUALITY,
} as const;

export const ComfyUiTagExtractionSchema = ark.object({
	positiveNodeTypes: ark
		.array(ark.string())
		.default(["CLIPTextEncode", "CR Combine Prompt"]),
	negativeKeywords: ark.array(ark.string()).default(["negative"]),
	negativeTags: ark.array(ark.string()).default(["lowres"]),
});

const DEFAULT_COMFYUI_TAG_EXTRACTION = {
	positiveNodeTypes: ["CLIPTextEncode", "CR Combine Prompt"],
	negativeKeywords: ["negative"],
	negativeTags: ["lowres"],
};

export const TagExtractionConfigSchema = ark.object({
	comfyui: ComfyUiTagExtractionSchema.default(DEFAULT_COMFYUI_TAG_EXTRACTION),
});

const DEFAULT_EXTENSIONS = {
	image: [".jpg", ".jpeg", ".png", ".webp"],
	video: [".mp4", ".webm", ".mov"],
	audio: [".mp3", ".wav"],
};

const DEFAULT_TAG_EXTRACTION_CONFIG = {
	comfyui: DEFAULT_COMFYUI_TAG_EXTRACTION,
};

export const MediaConfigSchema = ark.object({
	supportedExtensions: ark
		.object({
			image: ark.array(ark.string()).default(DEFAULT_EXTENSIONS.image),
			video: ark.array(ark.string()).default(DEFAULT_EXTENSIONS.video),
			audio: ark.array(ark.string()).default(DEFAULT_EXTENSIONS.audio),
		})
		.default(DEFAULT_EXTENSIONS),
	tagExtraction: TagExtractionConfigSchema.default(
		DEFAULT_TAG_EXTRACTION_CONFIG,
	),
});

const DEFAULT_MEDIA_CONFIG = {
	supportedExtensions: {
		image: DEFAULT_EXTENSIONS.image,
		video: DEFAULT_EXTENSIONS.video,
		audio: DEFAULT_EXTENSIONS.audio,
	},
	tagExtraction: {
		comfyui: DEFAULT_COMFYUI_TAG_EXTRACTION,
	},
};

const TagDictionaryConfigSchema = ark.object({
	fetchMissingWiki: ark.boolean(),
});

export const LoggingConfigSchema = ark.object({
	level: ark
		.enum(["trace", "debug", "info", "warn", "error", "fatal"])
		.default("info"),
});

const DEFAULT_LOGGING_CONFIG = {
	level: "info",
} as const;

export const AppConfigSchema = ark.object({
	version: ark.string().default("1.0.0"),
	mcp: mcpConfigSchema.prefault({}),
	jobs: JobsConfigSchema.default(DEFAULT_JOBS_CONFIG),
	ai: AiConfigSchema.default(DEFAULT_AI_CONFIG),
	downloads: DownloadsConfigSchema.default(DEFAULT_DOWNLOADS_CONFIG),
	storage: StorageConfigSchema.default(DEFAULT_STORAGE_CONFIG),
	media: MediaConfigSchema.default(DEFAULT_MEDIA_CONFIG),
	tagDictionary: TagDictionaryConfigSchema.default({ fetchMissingWiki: false }),
	logging: LoggingConfigSchema.default(DEFAULT_LOGGING_CONFIG),
});

// Defaults belong to file loading. Omitting a section in an update must preserve it.
export const AppConfigUpdateSchema = ark
	.object({
		version: ark.string(),
		mcp: mcpConfigUpdateSchema,
		jobs: JobsConfigSchema,
		ai: AiConfigSchema,
		downloads: DownloadsConfigSchema,
		storage: StorageConfigSchema,
		media: MediaConfigSchema,
		tagDictionary: TagDictionaryConfigSchema.partial(),
		logging: LoggingConfigSchema,
	})
	.partial();
export type AppConfigUpdate = ark.Output<typeof AppConfigUpdateSchema>;
export type AppConfig = ark.Output<typeof AppConfigSchema>;

export const defaultAppConfig = AppConfigSchema.parse({});
