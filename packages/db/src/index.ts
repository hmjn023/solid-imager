import { createGenerationPresetRepository } from "./repositories/generation-preset-repository";
export { createPublicationQueue } from "./repositories/run-completion";
export { bindJsonb } from "./jsonb";
export { auditImportRequests } from "./repositories/import-requests";
import { createMediaProcessingStateRepository } from "./repositories/media-processing-state-repository";
import { createAuthorRepository } from "./repositories/author-repository";
import { createCategoryRepository } from "./repositories/category-repository";
import { createCharacterRepository } from "./repositories/character-repository";
import { createCollectionRepository } from "./repositories/collection-repository";
import { createIpRepository } from "./repositories/ip-repository";
import { allocateJobId, createRunServices } from "./repositories/run-services";
import { createMediaRepository } from "./repositories/media-repository";
import { createPresetRepository } from "./repositories/preset-repository";
import { createProjectRepository } from "./repositories/project-repository";
import { createSearchSnapshotRepository } from "./repositories/search-snapshot-repository";
import { createSourceRepository } from "./repositories/source-repository";
import { createTagRepository } from "./repositories/tag-repository";
import { createTagDictionaryRepository } from "./repositories/tag-dictionary-repository";
import { createUserRepository } from "./repositories/user-repository";
import type { DrizzleExecutor } from "./types";

export type { DrizzleExecutor } from "./types";
export {
	JobOutputError,
	requireJobTransaction,
	activeClaim,
	jobClock,
	newLease,
} from "./repositories/job-lease";
export {
	captureVectorStamps,
	lockVectorWrite,
	vectorStamp,
} from "./repositories/vector-write";
export {
	createRunServices,
	findLatestCcipJob,
	retryStandaloneRun,
} from "./repositories/run-services";
export { relations } from "./relations";
export {
	lockTagNames,
	resolveTagNameRedirects,
} from "./repositories/tag-migration";
export { buildMediaSearchWhere } from "./repositories/media-repository";
export { createTransactionManager } from "./transaction-manager";
export {
	provenanceOverwriteSql,
	provenanceRankSql,
} from "./repositories/provenance";

/** Wire the repositories together once, preserving transaction-aware executor lookup. */
export function createRepositories(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
	logger: {
		info(data: unknown, message?: string): void;
		error(data: unknown, message?: string): void;
	},
	options?: { jitDisabled?: boolean },
) {
	const author = createAuthorRepository(getExecutor);
	const tag = createTagRepository(getExecutor);
	return {
		author,
		category: createCategoryRepository(getExecutor),
		character: createCharacterRepository(getExecutor),
		collection: createCollectionRepository(getExecutor),
		ip: createIpRepository(getExecutor),
		job: createRunServices(getExecutor),
		mediaProcessing: createMediaProcessingStateRepository(getExecutor),
		media: createMediaRepository(getExecutor, {
			jitDisabled: options?.jitDisabled,
			authorRepository: author,
			tagRepository: tag,
			logger,
		}),
		generationPreset: createGenerationPresetRepository(getExecutor),
		preset: createPresetRepository(getExecutor),
		project: createProjectRepository(getExecutor),
		searchSnapshot: createSearchSnapshotRepository(getExecutor),
		source: createSourceRepository(getExecutor),
		tag,
		tagDictionary: createTagDictionaryRepository(getExecutor),
		user: createUserRepository(getExecutor),
		allocateJobId: () => allocateJobId(getExecutor),
	};
}
export {
	ClosedImportScanError,
	createImportBatch,
	lockBatchAdmissions,
	sealImportScan,
} from "./repositories/import-batch";
export {
	authority,
	dedicatedImports,
	switchImports,
	selectedReceipts,
	addImportReceipts,
	decodeImport,
} from "./repositories/import-authority";
export { activeRuns } from "./run-storage";
export { inspectRuntime, switchRuntime } from "./repositories/run-authority";
export {
	recordSourceChange,
	claimSourceSync,
	renewSourceSync,
	registrationProgress,
	finishSourceSync,
} from "./repositories/source-sync";
export {
	lockActiveDownloadUrls,
	reserveDownload,
} from "./repositories/download-runs";
export * from "./repositories/regions";
export * from "./repositories/region-processing";

export { createFixedMediaBatch } from "./repositories/batch-runs";

export { savedCcipChunk } from "./repositories/job-payload";

export { claimSubmissions } from "./repositories/run-claims";

export { normalizedPayloadExpression } from "./repositories/job-payload";
