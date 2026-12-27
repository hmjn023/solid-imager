import "@solid-imager/core/ark-config";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import { resolveConfigPath, resolveThumbnailDirectory } from "../runtime-paths";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { IConfigService } from "@solid-imager/core/ports";
import {
	type AppConfig,
	type AppConfigUpdate,
	AppConfigSchema,
	defaultAppConfig,
} from "@solid-imager/core/config";
import { isRecord } from "@solid-imager/core/utils";
import { type } from "arktype";
import { logger } from "../logger";

type ConfigChangeListener = (config: AppConfig) => void;

function withResolvedStorage(config: AppConfig): AppConfig {
	const thumbnailDir = resolveThumbnailDirectory(config.storage.thumbnailDir);
	if (thumbnailDir === config.storage.thumbnailDir) return config;
	return { ...config, storage: { ...config.storage, thumbnailDir } };
}

export class ServerConfigService implements IConfigService {
	private config = withResolvedStorage(defaultAppConfig);
	private configuredThumbnailDir = defaultAppConfig.storage.thumbnailDir;
	private readonly configPath: string;
	private pendingSave = Promise.resolve();
	private listeners: ConfigChangeListener[] = [];

	constructor() {
		this.configPath = resolveConfigPath();
	}

	/**
	 * Synchronously loads the configuration from disk.
	 * If the file does not exist, it creates it with default values.
	 * Applies environment variable overrides.
	 */
	load(): void {
		try {
			let fileContent: unknown = {};

			if (fs.existsSync(this.configPath)) {
				try {
					const raw = fs.readFileSync(this.configPath, "utf-8");
					fileContent = JSON.parse(raw);
				} catch (error) {
					logger.fatal(
						{ err: error, path: this.configPath },
						"Failed to parse config.json. The file might be corrupted.",
					);
					throw new Error(
						`Configuration file at ${this.configPath} is corrupted: ${
							error instanceof Error ? error.message : String(error)
						}`,
					);
				}

				const parsedFromFile = AppConfigSchema(fileContent);
				if (!(parsedFromFile instanceof type.errors)) {
					// unknown フィールドを保持しつつ新しいスキーマデフォルトをマージ。
					// スキーマ検証はスキーマ外フィールドを除去するため、直接比較すると
					// ユーザーが手動追加したフィールドが原因で常に不一致となる。
					const merged = this.deepMerge(fileContent, parsedFromFile);
					if (!isDeepStrictEqual(merged, fileContent)) {
						fs.writeFileSync(this.configPath, JSON.stringify(merged, null, 2));
						logger.info("config.json migrated with new default fields");
					}
					fileContent = merged;
				}
			} else {
				fs.mkdirSync(path.dirname(this.configPath), {
					recursive: true,
					mode: 0o700,
				});
				logger.info(
					{ path: this.configPath },
					"config.json not found, creating default",
				);
				// For init, we can write sync.
				fs.writeFileSync(
					this.configPath,
					JSON.stringify(defaultAppConfig, null, 2),
				);
				fileContent = defaultAppConfig;
			}

			// Apply Env Overrides
			const envOverrides = this.getEnvOverrides();
			const mergedConfig = this.deepMerge(fileContent, envOverrides);

			// Validate and Fix
			const result = AppConfigSchema(mergedConfig);

			if (!(result instanceof type.errors)) {
				this.generation++;
				this.configuredThumbnailDir = result.storage.thumbnailDir;
				this.config = withResolvedStorage(result);
			} else {
				const errors = result.issues;
				logger.error(
					{ errors },
					"Invalid configuration detected. Using fallback/defaults where possible.",
				);
				throw new Error(`Invalid configuration: ${JSON.stringify(errors)}`);
			}

			logger.debug({ config: this.config }, "Configuration loaded");
		} catch (error) {
			logger.fatal({ err: error }, "Failed to load configuration");
			throw error;
		}
	}

	private generation = 0;
	get aiGeneration() {
		return this.generation;
	}
	getConfig(): AppConfig {
		return this.config;
	}

	updateConfig(newConfig: AppConfigUpdate): Promise<void> {
		// Serialize the merge and atomic rename so concurrent patches observe the last saved policy.
		const saved = this.pendingSave.then(() => this.applyUpdate(newConfig));
		this.pendingSave = saved.catch(() => {});
		return saved;
	}

	private async applyUpdate(newConfig: AppConfigUpdate): Promise<void> {
		const merged = this.deepMerge(this.config, newConfig);

		const result = AppConfigSchema(merged);
		if (result instanceof type.errors) {
			const errors = result.issues;
			throw new Error(
				`Invalid configuration update: ${JSON.stringify(errors)}`,
			);
		}

		// Keep relative paths portable when unrelated settings are saved.
		const thumbnailDir =
			result.storage.thumbnailDir === this.config.storage.thumbnailDir
				? this.configuredThumbnailDir
				: result.storage.thumbnailDir;
		const stored = { ...result, storage: { ...result.storage, thumbnailDir } };
		await this.saveToDisk(stored);
		this.configuredThumbnailDir = thumbnailDir;
		const validatedConfig = withResolvedStorage(stored);

		if (!isDeepStrictEqual(this.config.ai, validatedConfig.ai))
			this.generation++;
		this.config = validatedConfig;

		this.notifyListeners();
	}

	async close() {
		this.listeners = [];
		await this.pendingSave;
	}

	onChange(listener: ConfigChangeListener): () => void {
		this.listeners.push(listener);
		return () => {
			this.listeners = this.listeners.filter((l) => l !== listener);
		};
	}

	private notifyListeners() {
		for (const listener of this.listeners) {
			try {
				listener(this.config);
			} catch (error) {
				logger.error({ err: error }, "Error in config listener");
			}
		}
	}

	private async saveToDisk(config: AppConfig): Promise<void> {
		const tempPath = `${this.configPath}.tmp`;
		await fsPromises.writeFile(tempPath, JSON.stringify(config, null, 2));
		await fsPromises.rename(tempPath, this.configPath);
	}

	private getEnvOverrides(): Record<string, unknown> {
		const overrides: Record<string, unknown> = {};
		const prefix = "CONFIG_";

		for (const [envKey, envValue] of Object.entries(process.env)) {
			if (!envKey.startsWith(prefix) || envValue === undefined) {
				continue;
			}

			let currentSchemaNode: unknown = defaultAppConfig;
			let currentOverrideNode: Record<string, unknown> = overrides;
			// CONFIG_AI_BASE_URL -> AIBASEURL
			let remainingKey = envKey
				.substring(prefix.length)
				.toUpperCase()
				.replace(/_/g, "");

			while (remainingKey.length > 0) {
				const keys = isRecord(currentSchemaNode)
					? Object.keys(currentSchemaNode)
					: [];
				const sortedKeys = keys.sort((a, b) => b.length - a.length);
				const matchingKey = sortedKeys.find((k) =>
					remainingKey.startsWith(k.toUpperCase()),
				);

				if (!matchingKey) {
					break;
				}

				if (remainingKey.length === matchingKey.length) {
					try {
						currentOverrideNode[matchingKey] = JSON.parse(envValue);
					} catch {
						currentOverrideNode[matchingKey] = envValue;
					}
					break;
				}

				remainingKey = remainingKey.substring(matchingKey.length);
				if (!currentOverrideNode[matchingKey]) {
					currentOverrideNode[matchingKey] = {};
				}
				const nextOverrideNode = currentOverrideNode[matchingKey];
				if (isRecord(nextOverrideNode)) {
					currentOverrideNode = nextOverrideNode;
				} else {
					const newNode = {};
					currentOverrideNode[matchingKey] = newNode;
					currentOverrideNode = newNode;
				}
				currentSchemaNode = isRecord(currentSchemaNode)
					? currentSchemaNode[matchingKey]
					: undefined;
			}
		}
		return overrides;
	}

	private deepMerge(target: unknown, source: unknown): unknown {
		if (!isRecord(target) || !isRecord(source)) {
			return source;
		}

		const output = { ...target };
		for (const key of Object.keys(source)) {
			if (Object.hasOwn(source, key)) {
				if (Object.hasOwn(target, key)) {
					output[key] = this.deepMerge(target[key], source[key]);
				} else {
					output[key] = source[key];
				}
			}
		}
		return output;
	}
}
