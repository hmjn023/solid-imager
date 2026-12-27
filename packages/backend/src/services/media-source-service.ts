import type { MediaSource, NewMediaSource } from "@solid-imager/core/sources";
import { logger } from "../logger";
import { DrizzleSourceRepository } from "../db/repositories";
import { ccipVectorService } from "./ccip-vector-service";

/**
 * Custom error class for fetch operations.
 */
export class FetchError {
	readonly _tag = "FetchError";
	readonly message: string;
	readonly status?: number;
	constructor(message: string, status?: number) {
		this.message = message;
		this.status = status;
	}
}

const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_INTERNAL_SERVER_ERROR = 500;

// Initialize repository
const sourceRepo = DrizzleSourceRepository;

const fetchSourcesServer = async (): Promise<MediaSource[]> =>
	await sourceRepo.findAll();

const createSourceServer = async (
	sourceData: NewMediaSource,
): Promise<MediaSource[]> => {
	const result = await sourceRepo.create(sourceData);
	return [result];
};

const updateSourceServer = async (
	mediaSourceId: string,
	sourceData: Partial<MediaSource>,
): Promise<MediaSource[]> => {
	const result = await sourceRepo.update(mediaSourceId, sourceData);
	return [result];
};

const fetchSourceByIdServer = async (
	mediaSourceId: string,
): Promise<(MediaSource | undefined)[]> => {
	try {
		const result = await sourceRepo.findById(mediaSourceId);
		return result ? [result] : [];
	} catch (_error) {
		return [];
	}
};

const deleteSourceServer = async (
	mediaSourceId: string,
): Promise<MediaSource[]> => {
	// The repository currently returns void for delete(), but the service expects MediaSource[].
	// We fetch it first before deleting to satisfy the return type if needed.
	const source = await sourceRepo.findById(mediaSourceId);
	await sourceRepo.delete(mediaSourceId);
	try {
		const { deleteSourceThumbnails } = await import("../jobs/thumbnails");
		await deleteSourceThumbnails(mediaSourceId);
	} catch (err) {
		logger.warn(
			{ err, mediaSourceId },
			"Failed to clear thumbnails after source deletion",
		);
	}
	try {
		await ccipVectorService.deleteBySource(mediaSourceId);
	} catch (err) {
		logger.warn(
			{ err, mediaSourceId },
			"Failed to delete CCIP vectors during source deletion",
		);
	}
	return source ? [source] : [];
};

/**
 * Tests the connection to a specified media source.
 * @param {string} mediaSourceId - The ID of the media source to test.
 * @returns {Promise<any>} A promise that resolves with the connection test result.
 */
const testConnectionServer = async (mediaSourceId: string) => {
	const { getDriver } = await import("../storage/factory");

	try {
		const source = await sourceRepo.findById(mediaSourceId);
		if (!source) {
			throw new FetchError(
				"指定されたメディアソースが見つかりません",
				HTTP_STATUS_NOT_FOUND,
			);
		}
		const driver = getDriver(source);
		const connectionTest = await driver.testConnection();
		if (!connectionTest.success) {
			throw new FetchError(
				`接続に失敗しました: ${connectionTest.message ?? "不明なエラー"}`,
				HTTP_STATUS_INTERNAL_SERVER_ERROR,
			);
		}
		return connectionTest;
	} catch (error: unknown) {
		if (error instanceof FetchError) {
			throw error;
		}
		const errorMessage = error instanceof Error ? error.message : String(error);
		throw new FetchError(
			`Failed to test media source connection: ${errorMessage}`,
			HTTP_STATUS_INTERNAL_SERVER_ERROR,
		);
	}
};

const getStatusServer = async (mediaSourceId: string) => {
	try {
		const test = await testConnectionServer(mediaSourceId);
		return {
			mediaSourceId,
			status: test.success ? "active" : "error",
			message: test.message,
			lastChecked: new Date(),
		};
	} catch (error: unknown) {
		const errorMessage = error instanceof Error ? error.message : String(error);
		return {
			mediaSourceId,
			status: "error",
			message: errorMessage,
			lastChecked: new Date(),
		};
	}
};

export const MediaSourceService = {
	fetchSources: fetchSourcesServer,
	createSource: createSourceServer,
	updateSource: updateSourceServer,
	fetchSourceById: fetchSourceByIdServer,
	deleteSource: deleteSourceServer,
	testConnection: testConnectionServer,
	getStatus: getStatusServer,
};
