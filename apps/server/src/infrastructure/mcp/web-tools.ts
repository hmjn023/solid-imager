import "@solid-imager/core/ark-config";
import {
	ccipExtractionRequestSchema,
	startCcipExtractionResponseSchema,
} from "@solid-imager/core/tagging";
import type { WebToolInfo } from "@solid-imager/core/config";
import { t, type StaticMessageKey } from "@solid-imager/i18n";
import { mediaLocationSchema } from "@solid-imager/core/media";
import { searchState } from "@solid-imager/ui/search/state";
import { toast } from "@solid-imager/ui/toast";
import type { QueryClient } from "@tanstack/solid-query";
import { type, type Type } from "arktype";
import { orpc } from "~/infrastructure/api-clients/orpc-client";
import type { WorkspaceNavigation } from "~/presentation/workspace-navigation";
import {
	afterCommit,
	createViewActions,
	ViewActionError,
} from "~/presentation/workspace-actions";
import {
	afterWebViewPaint,
	readWorkspaceView,
} from "~/presentation/workspace-view";

function invalidInputMessage(error: unknown): string | null {
	if (error instanceof type.errors) return error.summary;
	if (error instanceof Error && error.name === "TraversalError")
		return error.message;
	return null;
}

function defineTool<Schema extends Type<object>, Result extends object>(
	name: string,
	description: string,
	readOnly: boolean,
	inputSchema: Schema,
	run: (
		input: Schema["infer"],
		signal: AbortSignal,
		origin: string,
	) => Promise<Result>,
) {
	return {
		name,
		description,
		readOnly,
		inputSchema,
		execute: (input: unknown, signal: AbortSignal, origin: string) =>
			run(inputSchema.assert(input), signal, origin),
	};
}

const pageFields = {
	limit: "1 <= number.integer <= 5 = 5",
	offset: "0 <= number.integer <= 9007199254740991 = 0",
} as const;

const pageSchema = type({
	"+": "reject",
	...pageFields,
});

function pageOf<T>(items: T[], offset = 0, limit = 5, total = items.length) {
	return formatPage(
		items.slice(offset, offset + limit),
		offset,
		total,
		items.length,
	);
}

function formatPage<T>(
	items: T[],
	offset: number,
	total: number,
	endOffset = total,
) {
	const page: T[] = [];
	for (const item of items) {
		if (JSON.stringify([...page, item]).length > 1000) break;
		page.push(item);
	}
	return {
		items: page,
		total_count: total,
		page_size: page.length,
		next_offset:
			page.length > 0 && offset + page.length < endOffset
				? offset + page.length
				: null,
	};
}

export async function registerWebTools(
	context: WebMCP.ModelContext,
	published: WebToolInfo[],
	queryClient: QueryClient,
	navigation: WorkspaceNavigation,
	signal: AbortSignal,
) {
	if (signal.aborted) return;

	const views = createViewActions(navigation, queryClient);

	const currentView = (offset = 0, limit = 5) => {
		const view = readWorkspaceView();
		if (view?.kind === "media") {
			const media = view.media;
			return {
				view: "media",
				id: media.id,
				sourceId: media.mediaSourceId,
				fileName: media.fileName.slice(0, 120),
				width: media.width,
				height: media.height,
				tags: pageOf(
					media.tags.map(({ id, name, type }) => ({
						id,
						name: name.slice(0, 60),
						type,
					})),
					offset,
					limit,
				),
			};
		}
		if (view?.kind === "search") {
			return {
				view: "search",
				ready:
					view.ready &&
					view.resultsCurrent &&
					["data", "empty"].includes(view.state.phase),
				query: searchState.searchQuery.slice(0, 160),
				sourceId: searchState.selectedSource || null,
				selected_count: view.selectedIds.length,
				...pageOf(
					view.media.map(({ id, mediaSourceId, fileName }) => ({
						id,
						sourceId: mediaSourceId,
						fileName: fileName.slice(0, 60),
						selected: view.selectedIds.includes(id),
					})),
					offset,
					limit,
					view.total,
				),
			};
		}
		if (view?.kind === "jobs") {
			const job = view.job;
			return {
				view: "jobs",
				job: job ? { id: job.id, type: job.type, status: job.status } : null,
			};
		}
		return { view: "other", path: navigation.pathname() };
	};

	const tools = [
		defineTool(
			"get_current_view",
			"Inspect the open image, search results and selection, or selected job. Use to understand what the user is looking at before acting.",
			true,
			pageSchema,
			async ({ offset, limit }) => currentView(offset, limit),
		),
		defineTool(
			"select_search_source",
			"Change the source in the open search filters. Use to narrow the current search while preserving other filters. Leave the filters open for review.",
			false,
			type({
				"+": "reject",
				sourceId: type("string.uuid | null").describe(
					"Source ID, or null for all sources.",
				),
			}),
			async ({ sourceId }, execution, origin) => {
				execution.throwIfAborted();
				const view = readWorkspaceView();
				if (
					navigation.href() !== origin ||
					view?.kind !== "search" ||
					!view.ready
				)
					throw new ViewActionError(
						"Open the search view and wait for it to load.",
						"SEARCH_VIEW_REQUIRED",
					);
				const select = view.sourceSelect;
				// UI SDK returns undefined before the filter's Select is attached.
				if (select.getValue() === undefined)
					throw new ViewActionError(
						"Open the search filters and wait for the source field to load.",
						"SEARCH_FILTERS_CLOSED",
					);
				if (document.querySelector('[aria-modal="true"]:not([data-closed])'))
					throw new ViewActionError(
						"Finish editing or close the dialog before changing the source.",
						"VIEW_BUSY",
					);
				const option =
					sourceId === null
						? { id: "", name: t("labels.allSources") }
						: view.sources?.find(({ id }) => id === sourceId);
				if (!option)
					throw new ViewActionError(
						"Source is unavailable. Use sources_list to find a current ID.",
						"SOURCE_NOT_FOUND",
					);
				select.setValue({ id: option.id, name: option.name });
				await afterWebViewPaint(execution);
				if (select.getValue()?.id !== option.id)
					throw new ViewActionError(
						"Source selection could not be confirmed. Check the current filters before retrying.",
						"SOURCE_SELECTION_UNCONFIRMED",
					);
				return { sourceId };
			},
		),
		defineTool(
			"open_media",
			"Open an image and its metadata in this tab. Use when the user wants to inspect an image from the search results.",
			false,
			mediaLocationSchema.merge({ "+": "reject" }),
			async (location, execution, origin) => {
				await views.show({ kind: "media", ...location }, execution, origin);
				return currentView();
			},
		),
		defineTool(
			"ai_startCcipExtraction",
			"Queue CCIP feature extraction for an image. Set showJob when the user wants to follow progress in this tab. Returns the queued job ID.",
			false,
			ccipExtractionRequestSchema.merge({
				showJob: type("boolean")
					.describe("Open the queued job in this tab.")
					.default(false),
			}),
			async ({ showJob, ...input }, execution, origin) => {
				if (showJob) views.beforeNavigation(execution, origin);
				const result = startCcipExtractionResponseSchema.assert(
					await orpc.config.callWebTool(
						{
							name: "ai_startCcipExtraction",
							arguments: { ...input, trackJob: true },
						},
						{ signal: execution },
					),
				);
				const jobId = result.jobId;
				if (!showJob || !result.success || !jobId) return result;
				return afterCommit(result, () =>
					views.show({ kind: "job", jobId }, execution, origin),
				);
			},
		),
	];

	const labels: Record<string, StaticMessageKey> = {
		get_current_view: "webMcp.inspectView",
		open_media: "webMcp.openMedia",
		select_search_source: "mcpPublicationSettings.selectSearchSource",
		ai_startCcipExtraction: "webMcp.startCcipExtraction",
	};
	let running = false;
	const results = await Promise.allSettled(
		published.map(async (entry) => {
			const tool = tools.find(({ name }) => name === entry.name);
			if (!tool) {
				return context.registerTool(
					{
						name: entry.name,
						title: entry.title,
						description: entry.description,
						inputSchema: entry.inputSchema,
						annotations: {
							untrustedContentHint: true,
							...(entry.readOnly && { readOnlyHint: true }),
						},
						async execute(args, options) {
							try {
								return await orpc.config.callWebTool(
									{ name: entry.name, arguments: args },
									{ signal: AbortSignal.any([signal, options.signal]) },
								);
							} catch (error) {
								return {
									error:
										error instanceof Error ? error.message : "Tool call failed",
									code: "TOOL_FAILED",
								};
							}
						},
					},
					{ signal },
				);
			}
			return context.registerTool(
				{
					name: tool.name,
					description: tool.description,
					inputSchema: tool.inputSchema["~standard"].jsonSchema.input({
						target: "draft-2020-12",
					}),
					annotations: {
						...(tool.readOnly ? { readOnlyHint: true } : {}),
						...(tool.name !== "select_search_source"
							? { untrustedContentHint: true }
							: {}),
					},
					async execute(input, options) {
						if (running)
							return {
								error:
									"Another operation is running. Wait for it to finish before retrying.",
								code: "BUSY",
								retryable: true,
							};
						running = true;
						const execution = AbortSignal.any([signal, options.signal]);
						const id = `webmcp-${crypto.randomUUID()}`;
						const action = t(labels[tool.name]);
						toast.loading(t("webMcp.running", { action }), { id });
						try {
							execution.throwIfAborted();
							// Another tab may have unpublished this tool since the last discovery.
							const origin = navigation.href();
							const { mcp } = await orpc.config.get(undefined, {
								signal: execution,
							});
							if (!mcp.web.includes(tool.name))
								throw new ViewActionError(
									"This tool is no longer published.",
									"NOT_PUBLISHED",
								);
							const result = await tool.execute(input, execution, origin);
							if (
								"presentation" in result &&
								result.presentation === "unconfirmed"
							) {
								toast.info(t("webMcp.presentationUnconfirmed", { action }), {
									id,
								});
								return result;
							}
							toast.success(t("webMcp.completed", { action }), { id });
							return result;
						} catch (error) {
							const canceled = execution.aborted;
							toast.error(
								t(canceled ? "webMcp.canceled" : "webMcp.failed", { action }),
								{ id },
							);
							const validationMessage = invalidInputMessage(error);
							return {
								error: canceled
									? "Operation canceled. Inspect the current view before retrying; completed changes may remain."
									: validationMessage !== null
										? validationMessage.slice(0, 1000)
										: error instanceof ViewActionError
											? error.message
											: `Could not finish ${tool.name}. Inspect the current view and check IDs and the server connection before retrying; completed changes may remain.`,
								code: canceled
									? "CANCELED"
									: validationMessage !== null
										? "INVALID_INPUT"
										: error instanceof ViewActionError
											? error.code
											: "OPERATION_FAILED",
								retryable: false,
							};
						} finally {
							running = false;
						}
					},
				},
				{ signal },
			);
		}),
	);
	for (const [index, result] of results.entries()) {
		if (result.status === "rejected" && !signal.aborted) {
			console.warn(
				`Could not register WebMCP tool ${published[index]?.name}`,
				result.reason,
			);
		}
	}
}
