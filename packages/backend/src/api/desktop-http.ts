import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { SmartCoercionHandlerPlugin } from "@orpc/json-schema";
import {
	ResponseHeadersHandlerPlugin,
	type ResponseHeadersHandlerPluginContext,
} from "@orpc/server/plugins";
import { ORPCError } from "@orpc/server";
import { isRecord } from "@solid-imager/core/utils";
import { appRouter } from "./app-router";
import { schemaConverter } from "./schema-converter";
import { afterLibraryCall } from "./library-writes";

// Only stream/file procedures and the viewer's per-request bearer session use HTTP.
// In particular, the browser-extension control channel is not mounted here.
const { viewer, ai, media, sources, jobs } = appRouter;
export const desktopHttpRouter = {
	viewer: {
		search: viewer.search,
		suggestTags: viewer.suggestTags,
		danbooruThumbnail: viewer.danbooruThumbnail,
		checkPixivSession: viewer.checkPixivSession,
		issuePixivCode: viewer.issuePixivCode,
		loginPixiv: viewer.loginPixiv,
		logoutPixiv: viewer.logoutPixiv,
		pixivAnimation: viewer.pixivAnimation,
		pixivArtwork: viewer.pixivArtwork,
		pixivBookmarkState: viewer.pixivBookmarkState,
		pixivBookmarkTags: viewer.pixivBookmarkTags,
		pixivBookmarks: viewer.pixivBookmarks,
		pixivImage: viewer.pixivImage,
		pixivRelatedPage: viewer.pixivRelatedPage,
		setPixivBookmark: viewer.setPixivBookmark,
		pixivRelated: viewer.pixivRelated,
	},
	ai: {
		segmentRegion: ai.segmentRegion,
		tag: ai.tag,
		tagOppaiOracle: ai.tagOppaiOracle,
		detectAndCropCharacters: ai.detectAndCropCharacters,
	},
	media: { upload: media.upload },
	sources: { enqueueImport: sources.enqueueImport },
	jobs: { downloadArtifact: jobs.downloadArtifact },
};
interface DesktopContext extends ResponseHeadersHandlerPluginContext {
	headers: Headers;
	pixivAuthorization?: string;
}
function safeName(value: unknown) {
	return (
		typeof value === "string" &&
		value.trim().length > 0 &&
		value !== "." &&
		value !== ".." &&
		!value.includes("/") &&
		!value.includes("\\") &&
		!value.includes("\0")
	);
}
export function createDesktopHttp() {
	const handler = new OpenAPIHandler<DesktopContext>(desktopHttpRouter, {
		plugins: [
			new ResponseHeadersHandlerPlugin(),
			new SmartCoercionHandlerPlugin({ converters: [schemaConverter] }),
		],
		clientInterceptors: [
			async (options) => {
				const { path } = options;
				if (["media", "sources", "ai"].includes(path[0])) {
					const data = options.input;
					if (
						!isRecord(data) ||
						!(data.file instanceof File) ||
						!safeName(data.file.name) ||
						(data.filename !== undefined && !safeName(data.filename))
					)
						throw new ORPCError("BAD_REQUEST");
				}
				return options.next();
			},
		],
		interceptors: [
			async (options) => {
				const { path, request } = options;
				const result = await options.next();
				afterLibraryCall(path, request.method);
				return result;
			},
		],
	});
	return async (request: Request, prefix: `/${string}`) => {
		const headers = request.headers;
		const { response } = await handler.handle(request, {
			prefix,
			context: {
				headers,
				pixivAuthorization: headers.get("authorization") ?? undefined,
			},
		});
		return response ?? new Response(null, { status: 404 });
	};
}
