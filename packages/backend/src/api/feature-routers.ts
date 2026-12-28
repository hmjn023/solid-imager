import { aiRouter } from "./routers/ai-router";
import { authorsRouter } from "./routers/authors-router";
import { categoriesRouter } from "./routers/categories-router";
import { charactersRouter } from "./routers/characters-router";
import { directoriesRouter } from "./routers/directories-router";
import { downloadsRouter } from "./routers/downloads-router";
import { viewerRouter } from "./routers/viewer-router";
import { danbooruRouter } from "./routers/danbooru-router";
import { importsRouter } from "./routers/imports-router";
import { ipsRouter } from "./routers/ips-router";
import { jobsRouter } from "./routers/jobs-router";
import { mediaToolsRouter } from "./routers/media-tools-router";
import { mediaRouter } from "./routers/media-router";
import { presetsRouter } from "./routers/presets-router";
import { generationPresetsRouter } from "./routers/generation-presets-router";
import { generationRouter } from "./routers/generation-router";
import { projectsRouter } from "./routers/projects-router";
import { searchSnapshotsRouter } from "./routers/search-snapshots-router";
import { sourcesRouter } from "./routers/sources-router";
import { tagsRouter } from "./routers/tags-router";
import { thumbnailsRouter } from "./routers/thumbnails-router";
import { utilsRouter } from "./routers/utils-router";

/** Feature procedures shared by the API and the MCP tool catalog. */
export const featureRouters = {
	viewer: viewerRouter,
	danbooru: danbooruRouter,
	sources: sourcesRouter,
	tags: tagsRouter,
	media: mediaRouter,
	tools: mediaToolsRouter,
	categories: categoriesRouter,
	projects: projectsRouter,
	characters: charactersRouter,
	ips: ipsRouter,
	authors: authorsRouter,
	thumbnails: thumbnailsRouter,
	downloads: downloadsRouter,
	directories: directoriesRouter,
	ai: aiRouter,
	imports: importsRouter,
	jobs: jobsRouter,
	utils: utilsRouter,
	presets: presetsRouter,
	generationPresets: generationPresetsRouter,
	generation: generationRouter,
	searchSnapshots: searchSnapshotsRouter,
};
