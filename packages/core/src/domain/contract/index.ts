import type { RouterContractClient } from "@orpc/contract";
export { aiContract } from "./ai.contract";
export { authorsContract } from "./authors.contract";
export { categoriesContract } from "./categories.contract";
export { charactersContract } from "./characters.contract";
export { configContract } from "./config.contract";
export { viewerContract } from "./viewer.contract";
export { danbooruContract } from "./danbooru.contract";
export { directoriesContract } from "./directories.contract";
export { downloadsContract } from "./downloads.contract";
export { importsContract } from "./imports.contract";
export { ipsContract } from "./ips.contract";
export { jobsContract } from "./jobs.contract";
export { mediaToolsContract } from "./media-tools.contract";
export { mediaContract } from "./media.contract";
export { presetsContract } from "./presets.contract";
export { generationPresetsContract } from "./generation-presets.contract";
export { generationContract } from "./generation.contract";
export type { PresetOrpcLike } from "./presets-client";
export { projectsContract } from "./projects.contract";
export { searchSnapshotsContract } from "./search-snapshots.contract";
export type { SearchSnapshotsOrpcLike } from "./search-snapshots-client";
export { sourcesContract } from "./sources.contract";
export { tagsContract } from "./tags.contract";
export { thumbnailsContract } from "./thumbnails.contract";
export { utilsContract } from "./utils.contract";

import { aiContract } from "./ai.contract";
import { authorsContract } from "./authors.contract";
import { categoriesContract } from "./categories.contract";
import { charactersContract } from "./characters.contract";
import { configContract } from "./config.contract";
import { viewerContract } from "./viewer.contract";
import { danbooruContract } from "./danbooru.contract";
import { directoriesContract } from "./directories.contract";
import { downloadsContract } from "./downloads.contract";
import { healthContract } from "./health.contract";
import { importsContract } from "./imports.contract";
import { ipsContract } from "./ips.contract";
import { jobsContract } from "./jobs.contract";
import { mediaToolsContract } from "./media-tools.contract";
import { mediaContract } from "./media.contract";
import { presetsContract } from "./presets.contract";
import { generationPresetsContract } from "./generation-presets.contract";
import { generationContract } from "./generation.contract";
import { projectsContract } from "./projects.contract";
import { searchSnapshotsContract } from "./search-snapshots.contract";
import { sourcesContract } from "./sources.contract";
import { tagsContract } from "./tags.contract";
import { thumbnailsContract } from "./thumbnails.contract";
import { utilsContract } from "./utils.contract";

/**
 * API Contract Definition
 * フロントエンド（Desktop SPAアプリ、ブラウザ拡張等）とバックエンドで共有される型定義
 */
export const appContract = {
	health: healthContract,
	viewer: viewerContract,
	danbooru: danbooruContract,
	sources: sourcesContract,
	tags: tagsContract,
	media: mediaContract,
	tools: mediaToolsContract,
	categories: categoriesContract,
	projects: projectsContract,
	characters: charactersContract,
	ips: ipsContract,
	authors: authorsContract,
	thumbnails: thumbnailsContract,
	downloads: downloadsContract,
	directories: directoriesContract,
	ai: aiContract,
	imports: importsContract,
	jobs: jobsContract,
	utils: utilsContract,
	config: configContract,
	presets: presetsContract,
	generationPresets: generationPresetsContract,
	generation: generationContract,
	searchSnapshots: searchSnapshotsContract,
};

export type AppContract = typeof appContract;

export type AppContractClient = RouterContractClient<AppContract>;

export type { SourceSyncResult } from "./sources.contract";
export { isDocumentedProcedure, isMcpEligibleProcedure } from "./publication";
export type { DesktopBridge, DesktopQueries } from "./desktop";
