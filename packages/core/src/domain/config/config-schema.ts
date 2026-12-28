import "../../ark.config";
import { type } from "arktype";

import { mcpConfigSchema, mcpConfigUpdateSchema } from "./mcp";

const DEFAULT_JOBS_CONCURRENCY = 3;
const DEFAULT_JOBS_POLL_INTERVAL = 1000;
const MIN_JOBS_CONCURRENCY = 1;
const MIN_JOBS_POLL_INTERVAL = 100;
const DEFAULT_AUTO_TAGGING = false;
const DEFAULT_AUTO_CCIP_EXTRACTION = false;

export const JobsConfigSchema = type({
	concurrency: type.number
		.atLeast(MIN_JOBS_CONCURRENCY)
		.default(DEFAULT_JOBS_CONCURRENCY),
	aiConcurrency: type.number.atLeast(MIN_JOBS_CONCURRENCY).default(1),
	pollIntervalMs: type.number
		.atLeast(MIN_JOBS_POLL_INTERVAL)
		.default(DEFAULT_JOBS_POLL_INTERVAL),
	enableAutoTagging: type.boolean.default(DEFAULT_AUTO_TAGGING),
	enableAutoCcipExtraction: type.boolean.default(DEFAULT_AUTO_CCIP_EXTRACTION),
	enableAutoEmbeddingExtraction: "boolean = false",
});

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

export const AiProviderSchema = type(
	"'auto' | 'cpu' | 'cuda' | 'tensorrt' | 'directml' | 'intel_gpu' | 'intel_npu' | 'amd_gpu' | 'amd_npu' | 'openvino'",
);
export type AiProvider = typeof AiProviderSchema.infer;

const DEFAULT_AI_PROVIDER: AiProvider = "auto";

export const AiConfigSchema = type({
	baseUrl: type.string.default(DEFAULT_AI_BASE_URL),
	timeoutMs: type.number.atLeast(MIN_AI_TIMEOUT).default(DEFAULT_AI_TIMEOUT),
	provider: AiProviderSchema.default(DEFAULT_AI_PROVIDER),
	"device?": type("string.trim").to("string <= 64"),
});

export type AiConfig = typeof AiConfigSchema.infer;

const DEFAULT_DOWNLOAD_RATE_LIMIT_ENABLED = true;
const DEFAULT_DOWNLOAD_REQUEST_INTERVAL_MS = 1_000;
const MAX_DOWNLOAD_REQUEST_INTERVAL_MS = 60_000;

export const DownloadsConfigSchema = type({
	rateLimitEnabled: type.boolean.default(DEFAULT_DOWNLOAD_RATE_LIMIT_ENABLED),
	requestIntervalMs: type.number
		.atLeast(0)
		.atMost(MAX_DOWNLOAD_REQUEST_INTERVAL_MS)
		.default(DEFAULT_DOWNLOAD_REQUEST_INTERVAL_MS),
});

const DEFAULT_THUMB_DIR = ".cache/thumbnails";
const DEFAULT_THUMB_SIZE = 512;
const DEFAULT_THUMB_QUALITY = 80;
const MIN_THUMB_SIZE = 64;
const MAX_THUMB_SIZE = 4096;
const MIN_THUMB_QUALITY = 1;
const MAX_THUMB_QUALITY = 100;

export const StorageConfigSchema = type({
	thumbnailDir: type.string.default(DEFAULT_THUMB_DIR),
	thumbnailSize: type.number
		.atLeast(MIN_THUMB_SIZE)
		.atMost(MAX_THUMB_SIZE)
		.default(DEFAULT_THUMB_SIZE),
	thumbnailQuality: type.number
		.atLeast(MIN_THUMB_QUALITY)
		.atMost(MAX_THUMB_QUALITY)
		.default(DEFAULT_THUMB_QUALITY),
});

export const ComfyUiTagExtractionSchema = type({
	positiveNodeTypes: type.string
		.array()
		.default(() => ["CLIPTextEncode", "CR Combine Prompt", "Anima38BV2Prompt"]),
	negativeKeywords: type.string.array().default(() => ["negative"]),
	negativeTags: type.string.array().default(() => ["lowres"]),
});

export const TagExtractionConfigSchema = type({
	comfyui: ComfyUiTagExtractionSchema.default(() => ({})),
});

const DEFAULT_EXTENSIONS = {
	image: [".jpg", ".jpeg", ".png", ".webp", ".psd"],
	video: [".mp4", ".webm", ".mov"],
	audio: [".mp3", ".wav"],
} as const;

const supportedExtensionsSchema = type({
	image: type.string.array().default(() => [...DEFAULT_EXTENSIONS.image]),
	video: type.string.array().default(() => [...DEFAULT_EXTENSIONS.video]),
	audio: type.string.array().default(() => [...DEFAULT_EXTENSIONS.audio]),
});

export const MediaConfigSchema = type({
	supportedExtensions: supportedExtensionsSchema.default(() => ({})),
	tagExtraction: TagExtractionConfigSchema.default(() => ({})),
});

const TagDictionaryConfigSchema = type({
	fetchMissingWiki: "boolean",
});

export const LoggingConfigSchema = type({
	level: "'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' = 'info'",
});

export const AppConfigSchema = type({
	version: "string = '1.0.0'",
	mcp: mcpConfigSchema.default(() => ({})),
	jobs: JobsConfigSchema.default(() => ({})),
	ai: AiConfigSchema.default(() => ({})),
	downloads: DownloadsConfigSchema.default(() => ({})),
	storage: StorageConfigSchema.default(() => ({})),
	media: MediaConfigSchema.default(() => ({})),
	tagDictionary: TagDictionaryConfigSchema.default(() => ({
		fetchMissingWiki: false,
	})),
	logging: LoggingConfigSchema.default(() => ({})),
});

// Defaults belong to file loading. Omitting a section in an update must preserve it.
export const AppConfigUpdateSchema = type({
	"version?": "string",
	"mcp?": mcpConfigUpdateSchema,
	"jobs?": JobsConfigSchema,
	"ai?": AiConfigSchema,
	"downloads?": DownloadsConfigSchema,
	"storage?": StorageConfigSchema,
	"media?": MediaConfigSchema,
	"tagDictionary?": TagDictionaryConfigSchema.partial(),
	"logging?": LoggingConfigSchema,
});
export type AppConfigUpdate = typeof AppConfigUpdateSchema.infer;
export type AppConfig = typeof AppConfigSchema.infer;

export const defaultAppConfig = AppConfigSchema.assert({});
