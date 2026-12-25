import "@solid-imager/core/ark-config";
import { commandSchema } from "../command-schema";
import { renderSearch } from "./human-output";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { mediaContentPath, resolveServerUrl } from "@solid-imager/core/http";
import { Cli } from "incur";
import { type } from "arktype";
import { getClient } from "../orpc-client";
import {
	getErrorMessage,
	getServerBaseUrl,
	globalOptionDescriptions,
	globalOptions,
} from "../utils";

/**
 * Validates that a string is a valid CSS-like dimension for iTerm2
 */
function validateDimension(d: string): string {
	const dimensionRegex = /^(\d+(%|px|vh|vw)?|auto)$/;
	if (!dimensionRegex.test(d)) {
		throw new Error(
			`Invalid dimension: ${d}. Must be auto or a number with unit (%, px, vh, vw).`,
		);
	}
	return d;
}

/**
 * Safely resolves a download path to prevent traversal
 */
function resolveDownloadPath(
	output: string | undefined,
	defaultFilename: string,
	agent: boolean = false,
): string {
	const target = output || path.basename(defaultFilename);
	const resolved = path.resolve(target);

	// Security: If used by an AI agent (MCP), restrict to CWD
	if (agent && !resolved.startsWith(process.cwd())) {
		throw new Error(
			`Access denied: Agent is restricted to the current working directory. Path: ${resolved}`,
		);
	}

	return resolved;
}

const MIME_EXTENSION_MAP: Record<string, string> = {
	"image/jpeg": "jpg",
	"image/png": "png",
	"image/gif": "gif",
	"image/webp": "webp",
	"video/mp4": "mp4",
	"video/webm": "webm",
	"audio/mpeg": "mp3",
	"audio/wav": "wav",
	"audio/ogg": "ogg",
};

/**
 * Gets the file extension for a mime type
 */
function getExtensionFromMime(mime: string | null): string | null {
	if (!mime) return null;
	const baseMime = mime.split(";")[0].toLowerCase().trim();
	return MIME_EXTENSION_MAP[baseMime] || null;
}

/**
 * Ensures the filename has an appropriate extension based on Content-Type
 */
function ensureExtension(filename: string, contentType: string | null): string {
	if (path.extname(filename)) return filename;
	const ext = getExtensionFromMime(contentType);
	return ext ? `${filename}.${ext}` : filename;
}

const getArgs = type({ id: "string" });
const searchOptions = globalOptions.merge({
	"query?": type("string").describe("Search query text"),
	limit: type("number").describe("Max results").default(20),
	offset: type("number").describe("Pagination offset").default(0),
});
const searchOptionDescriptions = {
	...globalOptionDescriptions,
	query: "Search query text",
	limit: "Max results",
	offset: "Pagination offset",
} as const;
const viewArgs = type({ id: "string" });
const viewOptions = globalOptions.merge({
	width: type("string").describe("Width (e.g. 50%, 400px)").default("auto"),
	height: type("string").describe("Height (e.g. auto, 400px)").default("auto"),
});
const viewOptionDescriptions = {
	...globalOptionDescriptions,
	width: "Width (e.g. 50%, 400px)",
	height: "Height (e.g. auto, 400px)",
} as const;
const downloadArgs = type({ id: "string" });
const downloadOptions = globalOptions.merge({
	"output?": type("string").describe("Output file path (optional)"),
});
const downloadOptionDescriptions = {
	...globalOptionDescriptions,
	output: "Output file path (optional)",
} as const;

export interface BasicContext<
	TArgs = Record<string, unknown>,
	TOptions = Record<string, unknown>,
> {
	agent: boolean;
	args: TArgs;
	error: (options: { code: string; message: string }) => never;
	// Keep the success payload type visible to standalone handlers. The actual
	// incur implementation does not return from this helper, but the generic
	// return type preserves each handler's inferred result for its CLI contract.
	ok: (data: unknown) => never;
	options: TOptions;
}

export const getHandler = async (
	c: BasicContext<typeof getArgs.infer, typeof globalOptions.infer>,
) => {
	const rpc = getClient(c.options.remote);
	const sourceId = c.options.source;
	if (!sourceId) {
		return c.error({
			code: "VALIDATION_ERROR",
			message: "--source <sourceId> is required",
		});
	}
	try {
		const media = await rpc.media.get({ sourceId, mediaId: c.args.id });
		return c.ok({ media });
	} catch (e) {
		return c.error({ code: "FETCH_ERROR", message: getErrorMessage(e) });
	}
};

export const searchHandler = async (
	c: BasicContext<Record<string, never>, typeof searchOptions.infer>,
) => {
	const rpc = getClient(c.options.remote);
	try {
		const result = await rpc.media.search({
			sourceId: c.options.source || null,
			params: {
				limit: c.options.limit,
				offset: c.options.offset,
				condition: c.options.query
					? {
							type: "group",
							operator: "and",
							children: [
								{
									type: "criterion",
									target: "keyword",
									operator: "contains",
									value: c.options.query,
								},
							],
						}
					: undefined,
				sort: "date",
				order: "desc",
			},
		});
		return c.ok({ total: result.total, items: result.media });
	} catch (e) {
		return c.error({ code: "FETCH_ERROR", message: getErrorMessage(e) });
	}
};

export const viewHandler = async (
	c: BasicContext<typeof viewArgs.infer, typeof viewOptions.infer>,
) => {
	try {
		const width = validateDimension(c.options.width);
		const height = validateDimension(c.options.height);

		const sourceId = c.options.source;
		if (!sourceId) {
			return c.error({
				code: "VALIDATION_ERROR",
				message: "--source <sourceId> is required",
			});
		}

		const rpc = getClient(c.options.remote);
		const media = await rpc.media.get({ sourceId, mediaId: c.args.id });

		const url = resolveServerUrl(
			getServerBaseUrl(c.options.remote),
			mediaContentPath(sourceId, media.id),
		);
		const res = await fetch(url);
		if (!res.ok) {
			return c.error({
				code: "FETCH_ERROR",
				message: `Failed to fetch image binary: ${res.statusText} (${res.status})`,
			});
		}

		const arrayBuffer = await res.arrayBuffer();
		const buffer = Buffer.from(arrayBuffer);
		const base64 = buffer.toString("base64");

		const contentType = res.headers.get("Content-Type");
		const fileName = media.fileName || "image";
		const nameWithExt = ensureExtension(fileName, contentType);
		const name = Buffer.from(nameWithExt).toString("base64");

		const escapeCode = `\x1b]1337;File=name=${name};size=${buffer.length};inline=1;width=${width};height=${height}:${base64}\x07`;

		if (!c.agent) {
			process.stdout.write(`${escapeCode}\n`);
			return c.ok({ displayed: true });
		} else {
			return c.error({
				code: "VIEW_NOT_SUPPORTED",
				message: "Terminal image display is not supported in agent mode.",
			});
		}
	} catch (e) {
		return c.error({ code: "VIEW_ERROR", message: getErrorMessage(e) });
	}
};

export const downloadHandler = async (
	c: BasicContext<typeof downloadArgs.infer, typeof downloadOptions.infer>,
) => {
	try {
		const sourceId = c.options.source;
		if (!sourceId) {
			return c.error({
				code: "VALIDATION_ERROR",
				message: "--source <sourceId> is required",
			});
		}

		const rpc = getClient(c.options.remote);
		const media = await rpc.media.get({ sourceId, mediaId: c.args.id });

		const url = resolveServerUrl(
			getServerBaseUrl(c.options.remote),
			mediaContentPath(sourceId, media.id),
		);
		const res = await fetch(url);
		if (!res.ok) {
			return c.error({
				code: "FETCH_ERROR",
				message: `Failed to fetch media binary: ${res.statusText} (${res.status})`,
			});
		}

		if (!res.body) {
			return c.error({
				code: "FETCH_ERROR",
				message: "Response body is empty",
			});
		}
		const responseBody = res.body;

		const contentType = res.headers.get("Content-Type");
		const defaultFilename = ensureExtension(
			media.fileName || media.id,
			contentType,
		);
		const filename = resolveDownloadPath(
			c.options.output,
			defaultFilename,
			c.agent,
		);
		const fileStream = createWriteStream(filename);
		const nodeStream = Readable.from(
			(async function* () {
				const reader = responseBody.getReader();
				try {
					while (true) {
						const chunk = await reader.read();
						if (chunk.done) break;
						yield chunk.value;
					}
				} finally {
					reader.releaseLock();
				}
			})(),
		);

		await finished(nodeStream.pipe(fileStream));

		return c.ok({ message: `Downloaded to ${filename}` });
	} catch (e) {
		return c.error({ code: "DOWNLOAD_ERROR", message: getErrorMessage(e) });
	}
};

export const mediaCmd = Cli.create("media", { description: "Media operations" })
	.command("get", {
		description: "Get media metadata by ID",
		args: commandSchema(getArgs),
		options: commandSchema(globalOptions, globalOptionDescriptions),
		run: getHandler,
	})
	.command("search", {
		description: "Search media",
		options: commandSchema(searchOptions, searchOptionDescriptions),
		run: searchHandler,
		render: renderSearch,
	})
	.command("view", {
		description:
			"View an image directly in the terminal (Requires iTerm2/Kitty/WezTerm)",
		args: commandSchema(viewArgs),
		options: commandSchema(viewOptions, viewOptionDescriptions),
		run: viewHandler,
	})
	.command("download", {
		description: "Download media file by ID",
		args: commandSchema(downloadArgs),
		options: commandSchema(downloadOptions, downloadOptionDescriptions),
		run: downloadHandler,
	});
