import { createRepositories } from "@solid-imager/db";
import { logger } from "../logger";
import { getExecutor } from "./executor";

// initializeDb disables JIT on every PostgreSQL connection. PGlite has no LLVM JIT.
export const {
	author: AuthorRepository,
	category: DrizzleCategoryRepository,
	character: DrizzleCharacterRepository,
	collection: CollectionRepository,
	ip: IpRepository,
	job: JobRepository,
	media: MediaRepository,
	mediaProcessing: MediaProcessingRepository,
	generationPreset: DrizzleGenerationPresetRepository,
	preset: DrizzlePresetRepository,
	project: ProjectRepository,
	searchSnapshot: SearchSnapshotRepository,
	source: DrizzleSourceRepository,
	tag: TagRepository,
	tagDictionary: TagDictionaryRepository,
	user: UserRepository,
	allocateJobId,
} = createRepositories(getExecutor, logger, { jitDisabled: true });
