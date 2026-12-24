import { nativeInferenceProcess } from "./native-inference-process";
import { inferenceLifecycle } from "./inference-lifecycle";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@solid-imager/client";
import { ORPCError } from "@orpc/server";
import { logger } from "~/infrastructure/logger";
import type { AiConfig } from "@solid-imager/core/config";
import { appContract, type AppContract } from "@solid-imager/core/contract";
import type { IAiClient } from "@solid-imager/core/ports";
import {
	type CcipDifferenceResponse,
	type CcipFeatureResponse,
	ccipDifferenceResponseSchema,
	ccipFeatureResponseSchema,
	type OppaiOracleResponse,
	oppaiOracleResponseSchema,
	type TaggingResponse,
	taggingResponseSchema,
} from "@solid-imager/core/tagging";
import { asyncPool } from "@solid-imager/core/utils";
import type { NapiInferenceOptions } from "dghs-imgutils-rs";
import {
	type DghsImgutilsModule,
	loadDghsImgutils,
} from "~/infrastructure/ai/dghs-imgutils-loader";
import { createNativeInferenceOptions } from "~/infrastructure/ai/inference-options";
import {
	embeddingGemmaWorker,
	type EmbeddingGemmaWorker,
} from "~/infrastructure/ai/embedding-gemma-worker";
import {
	embeddingResponseSchema,
	embeddingTextRequestSchema,
} from "@solid-imager/core/search";

type RustAiClientConfig = Pick<
	AiConfig,
	"baseUrl" | "timeoutMs" | "provider" | "device"
>;

type DghsImgutilsWithCcipDistances = DghsImgutilsModule & {
	ccipDistances(
		feature: number[],
		candidates: number[][],
		modelName?: string,
	): number[] | Promise<number[]>;
};

function hasCcipDistances(
	value: DghsImgutilsModule,
): value is DghsImgutilsWithCcipDistances {
	return (
		typeof value === "object" &&
		value !== null &&
		"ccipDistances" in value &&
		typeof value.ccipDistances === "function"
	);
}

export class RustAiClient implements IAiClient {
	private baseUrl: string;
	private timeoutMs: number;
	private inferenceOptions: NapiInferenceOptions;
	private client: ReturnType<typeof createClient<AppContract>> | null = null;

	constructor(config: Partial<RustAiClientConfig> = {}) {
		this.baseUrl = config.baseUrl ?? "";
		this.timeoutMs = config.timeoutMs ?? 30_000;
		this.inferenceOptions = createNativeInferenceOptions({
			provider: config.provider ?? "auto",
			device: config.device,
		});
		this.refreshClient();
	}

	updateConfig(config: RustAiClientConfig) {
		this.baseUrl = config.baseUrl;
		this.timeoutMs = config.timeoutMs;
		this.inferenceOptions = createNativeInferenceOptions(config);
		this.refreshClient();
	}

	private refreshClient() {
		if (this.baseUrl) {
			this.client = createClient(appContract, {
				url: this.baseUrl,
				timeoutMs: this.timeoutMs,
			});
		} else {
			this.client = null;
		}
	}

	async offload(): Promise<void> {
		if (!this.client) return inferenceLifecycle.offload();
		try {
			await this.client.ai.offload({});
		} catch (error) {
			// Older remote servers can still run inference during a rolling upgrade.
			if (!(error instanceof ORPCError && error.code === "NOT_FOUND"))
				throw error;
			logger.warn("Remote AI server does not support model offload");
		}
	}

	getBaseUrl(): string {
		return this.baseUrl;
	}

	async healthCheck(): Promise<boolean> {
		if (this.baseUrl) {
			try {
				if (!this.client) {
					this.refreshClient();
				}
				if (this.client) {
					await this.client.config.get();
					return true;
				}
				return false;
			} catch {
				return false;
			}
		}

		try {
			const { getVersion } = loadDghsImgutils();
			return typeof getVersion() === "string";
		} catch {
			return false;
		}
	}

	private getExtensionFromBuffer(buffer: ArrayBuffer | Uint8Array): string {
		const bytes =
			buffer instanceof Uint8Array
				? buffer.subarray(0, 4)
				: new Uint8Array(buffer).subarray(0, 4);
		if (
			bytes[0] === 0x89 &&
			bytes[1] === 0x50 &&
			bytes[2] === 0x4e &&
			bytes[3] === 0x47
		)
			return ".png";
		if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
			return ".jpg";
		if (
			bytes[0] === 0x52 &&
			bytes[1] === 0x49 &&
			bytes[2] === 0x46 &&
			bytes[3] === 0x46
		)
			return ".webp";
		if (
			bytes[0] === 0x47 &&
			bytes[1] === 0x49 &&
			bytes[2] === 0x46 &&
			bytes[3] === 0x38
		)
			return ".gif";
		return ".png"; // fallback
	}

	private async callRemoteOrpcWithFile<T>(
		action: (
			client: ReturnType<typeof createClient<AppContract>>,
			file: File,
		) => Promise<T>,
		buffer: ArrayBuffer | Uint8Array,
		fileName?: string,
	): Promise<T> {
		if (!this.client) {
			throw new Error("Client is not initialized (baseUrl is empty)");
		}
		const finalName = fileName || `image${this.getExtensionFromBuffer(buffer)}`;
		const fileData =
			buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
		const file = new File([fileData as BlobPart], finalName);
		return action(this.client, file);
	}

	private async withTempFile<T>(
		buffer: ArrayBuffer | Uint8Array,
		prefix: string,
		callback: (filePath: string) => Promise<T>,
	): Promise<T> {
		const ext = this.getExtensionFromBuffer(buffer);
		const tmpPath = path.join(
			tmpdir(),
			`${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`,
		);
		const fileData =
			buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
		await Bun.write(tmpPath, fileData);
		try {
			return await callback(tmpPath);
		} finally {
			await Bun.file(tmpPath)
				.delete()
				.catch(() => {});
		}
	}

	async tagImage(imageBuffer: ArrayBuffer): Promise<TaggingResponse> {
		if (this.baseUrl) {
			const result = await this.callRemoteOrpcWithFile(
				(c, f) => c.ai.tag({ file: f }),
				imageBuffer,
			);
			return taggingResponseSchema.assert(result);
		}

		return this.withTempFile(imageBuffer, "rust-tag", (filePath) =>
			this.tagImageByPath(filePath),
		);
	}

	async extractImageEmbedding(imageBuffer: ArrayBuffer): Promise<number[]> {
		if (this.baseUrl) {
			const result = await this.callRemoteOrpcWithFile(
				(client, file) => client.ai.embeddingImage({ file }),
				imageBuffer,
			);
			return embeddingResponseSchema.assert(result).feature;
		}
		return this.withTempFile(imageBuffer, "rust-embedding", (filePath) =>
			this.extractImageEmbeddingByPath(filePath),
		);
	}

	async extractImageEmbeddingByPath(filePath: string): Promise<number[]> {
		if (this.baseUrl) {
			return this.extractImageEmbedding(await Bun.file(filePath).arrayBuffer());
		}
		const worker: { encode: EmbeddingGemmaWorker["encode"] } =
			embeddingGemmaWorker;
		return worker.encode("image", filePath, this.inferenceOptions);
	}

	async extractTextEmbedding(text: string): Promise<number[]> {
		const input = embeddingTextRequestSchema.assert({ text });
		if (this.client) {
			return embeddingResponseSchema.assert(
				await this.client.ai.embeddingText(input),
			).feature;
		}
		const worker: { encode: EmbeddingGemmaWorker["encode"] } =
			embeddingGemmaWorker;
		return worker.encode("text", input.text, this.inferenceOptions);
	}

	async tagImageByPath(filePath: string): Promise<TaggingResponse> {
		if (this.baseUrl) {
			const buffer = await Bun.file(filePath).bytes();
			const result = await this.callRemoteOrpcWithFile(
				(c, f) => c.ai.tag({ file: f }),
				buffer,
				path.basename(filePath),
			);
			return taggingResponseSchema.assert(result);
		}

		const result = await inferenceLifecycle.run("tagging", async () =>
			nativeInferenceProcess.call(
				"getPixaiTags",
				filePath,
				undefined,
				undefined,
				this.inferenceOptions,
			),
		);
		const attributes = "attributes" in result ? result.attributes : {};
		return taggingResponseSchema.assert({
			general: result.general,
			character: result.character,
			attributes,
			ips: result.ips,
			ips_mapping: result.ipsMapping,
		});
	}

	async tagImageOppaiOracleByPath(
		filePath: string,
	): Promise<OppaiOracleResponse> {
		if (this.baseUrl) {
			const buffer = await Bun.file(filePath).bytes();
			const result = await this.callRemoteOrpcWithFile(
				(c, f) => c.ai.tagOppaiOracle({ file: f }),
				buffer,
				path.basename(filePath),
			);
			return oppaiOracleResponseSchema.assert(result);
		}

		const result = await inferenceLifecycle.run("oppaioracle", async () =>
			nativeInferenceProcess.call(
				"getOppaioracleTags",
				filePath,
				undefined,
				undefined,
				undefined,
				this.inferenceOptions,
			),
		);
		return oppaiOracleResponseSchema.assert({
			general: result.general,
			rating: result.rating,
			tag: result.tag,
		});
	}

	async extractCcipFeature(
		imageBuffer: ArrayBuffer,
	): Promise<CcipFeatureResponse> {
		if (this.baseUrl) {
			const result = await this.callRemoteOrpcWithFile(
				(c, f) => c.ai.ccipFeature({ file: f }),
				imageBuffer,
			);
			return ccipFeatureResponseSchema.assert(result);
		}

		return this.withTempFile(imageBuffer, "rust-ccip", (filePath) =>
			this.extractCcipFeatureByPath(filePath),
		);
	}

	async extractCcipFeatureByPath(
		filePath: string,
	): Promise<CcipFeatureResponse> {
		if (this.baseUrl) {
			const buffer = await Bun.file(filePath).bytes();
			const result = await this.callRemoteOrpcWithFile(
				(c, f) => c.ai.ccipFeature({ file: f }),
				buffer,
				path.basename(filePath),
			);
			return ccipFeatureResponseSchema.assert(result);
		}

		const embedding = await inferenceLifecycle.run("ccip", async () =>
			nativeInferenceProcess.call(
				"ccipGetEmbedding",
				filePath,
				undefined,
				this.inferenceOptions,
			),
		);
		return ccipFeatureResponseSchema.assert({
			feature: embedding,
		});
	}

	async calculateCcipDifference(
		feature1: number[],
		feature2: number[],
	): Promise<CcipDifferenceResponse> {
		if (this.baseUrl) {
			if (!this.client) {
				throw new Error("Client is not initialized (baseUrl is empty)");
			}
			const result = await this.client.ai.ccipDifference({
				feature1,
				feature2,
			});
			return ccipDifferenceResponseSchema.assert(result);
		}

		const distance = await inferenceLifecycle.run("ccip-distance", async () =>
			nativeInferenceProcess.call("ccipDistance", feature1, feature2),
		);
		return ccipDifferenceResponseSchema.assert({
			difference: distance,
		});
	}

	async calculateCcipDistances(
		feature: number[],
		candidates: number[][],
	): Promise<number[]> {
		if (this.baseUrl) {
			if (!this.client) {
				throw new Error("Client is not initialized (baseUrl is empty)");
			}
			const result = await this.client.ai.ccipDistances({
				feature,
				candidates,
			});
			return result.distances;
		}

		if (!this.baseUrl) {
			const nativeModule = loadDghsImgutils();
			if (hasCcipDistances(nativeModule)) {
				return await inferenceLifecycle.run("ccip-distance", async () =>
					nativeInferenceProcess.call("ccipDistances", feature, candidates),
				);
			}
		}
		const settledResults = await asyncPool(
			candidates,
			50,
			async (candidate) => {
				const result = await this.calculateCcipDifference(feature, candidate);
				return result.difference;
			},
		);
		return settledResults.map((r) => {
			if (r.status === "fulfilled") return r.value;
			throw r.reason;
		});
	}
}
