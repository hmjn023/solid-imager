import "@solid-imager/core/ark-config";
import {
	ccipExtractionRequestSchema,
	startCcipExtractionResponseSchema,
} from "@solid-imager/core/tagging";
import type { WebToolInfo } from "@solid-imager/core/config";
import { t, type StaticMessageKey } from "@solid-imager/i18n";
import {
	defaultState,
	captureSearchSnapshotResponseSchema,
	searchSnapshotStateSchema,
} from "@solid-imager/core/search";
import { sourcesQueryKeys } from "@solid-imager/ui/query";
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
	mediaToolInputs,
	mediaToolOutputs,
} from "@solid-imager/core/media-tools";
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
			"search_media",
			"Search the library and show the results in this tab, replacing the current filters. Use when the user wants to find images together. Returns a brief result page; inspect more with get_current_view.",
			false,
			// The browser needs a serializable schema. Apply the array default
			// when executing instead of exporting an ArkType default factory.
			mediaToolInputs.search_media.omit("limit", "offset", "tags").merge(
				type({
					"+": "reject",
					"tags?": mediaToolInputs.search_media.get("tags"),
				}),
			),
			async ({ query, tags = [], sourceId }, execution, origin) => {
				views.beforeNavigation(execution, origin);
				const state = searchSnapshotStateSchema.assert({
					...defaultState,
					searchQuery: query,
					selectedTags: tags,
					selectedSource: sourceId ?? "",
				});
				const snapshot = captureSearchSnapshotResponseSchema.assert(
					await orpc.config.callWebTool(
						{ name: "search_media_capture_snapshot", arguments: { state } },
						{ signal: execution },
					),
				);
				await views.show(
					{
						kind: "search",
						snapshotId: snapshot.id,
						searchKey: JSON.stringify(state),
					},
					execution,
					origin,
				);
				return currentView();
			},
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
						"Source is unavailable. Use list_sources to find a current ID.",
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
			mediaToolInputs.get_media_details,
			async (location, execution, origin) => {
				await views.show({ kind: "media", ...location }, execution, origin);
				return currentView();
			},
		),
		defineTool(
			"edit_media_tags",
			"Open the target image, add or remove its tags, and show the updated tags. Use when the user asks to change an image's tags.",
			false,
			mediaToolInputs.edit_media_tags,
			async (input, execution, origin) => {
				const target = {
					kind: "media",
					sourceId: input.sourceId,
					mediaId: input.mediaId,
				} as const;
				await views.show(target, execution, origin);
				views.beforeNavigation(execution);
				const result = mediaToolOutputs.edit_media_tags.assert(
					await orpc.config.callWebTool(
						{ name: "edit_media_tags", arguments: input },
						{ signal: execution },
					),
				);
				return afterCommit(result, () =>
					views.reflectTags(target, input.action, input.tagIds, execution),
				);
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
		defineTool(
			"find_tags",
			"Find existing tags by name. Use to choose tag IDs before editing an image.",
			true,
			mediaToolInputs.find_tags.merge({ "+": "reject", ...pageFields }),
			async (input, execution) => {
				const result = mediaToolOutputs.find_tags.assert(
					await orpc.config.callWebTool(
						{ name: "find_tags", arguments: input },
						{ signal: execution },
					),
				);
				return {
					tags: result.tags.map(({ id, name }) => ({
						id,
						name: name.slice(0, 80),
					})),
					total_count: result.total,
					page_size: result.tags.length,
					next_offset:
						input.offset + result.tags.length < result.total
							? input.offset + result.tags.length
							: null,
				};
			},
		),
		defineTool(
			"list_sources",
			"List registered sources to choose one for searching. Use path to check whether a local directory is already registered.",
			true,
			mediaToolInputs.list_sources
				.pick("path")
				.merge({ "+": "reject", ...pageFields }),
			async (input, execution) => {
				const result = mediaToolOutputs.list_sources.assert(
					await orpc.config.callWebTool(
						{ name: "list_sources", arguments: input },
						{ signal: execution },
					),
				);
				return formatPage(
					result.sources.map(({ id, name, type, directory }) => ({
						id,
						name: name.slice(0, 80),
						type,
						...(directory !== undefined
							? {
									directory: directory.slice(0, 180),
									directory_truncated: directory.length > 180,
								}
							: {}),
					})),
					input.offset,
					result.total,
				);
			},
		),
		defineTool(
			"create_local_source",
			"Register a local directory on the server and show it in the sources list. Check list_sources first to avoid duplicates.",
			false,
			mediaToolInputs.create_local_source,
			async (input, execution) => {
				const { source, scan } = mediaToolOutputs.create_local_source.assert(
					await orpc.config.callWebTool(
						{ name: "create_local_source", arguments: input },
						{ signal: execution },
					),
				);
				await queryClient.invalidateQueries({
					queryKey: sourcesQueryKeys.all(),
				});
				await afterWebViewPaint(execution);
				return {
					source: {
						id: source.id,
						name: source.name.slice(0, 120),
						type: source.type,
					},
					scan,
				};
			},
		),
	];

	const labels: Record<string, StaticMessageKey> = {
		get_current_view: "webMcp.inspectView",
		open_media: "webMcp.openMedia",
		select_search_source: "mcpPublicationSettings.selectSearchSource",
		ai_startCcipExtraction: "webMcp.startCcipExtraction",
		search_media: "webMcp.searchMedia",
		edit_media_tags: "webMcp.editMediaTags",
		find_tags: "webMcp.findTags",
		list_sources: "webMcp.listSources",
		create_local_source: "webMcp.addSource",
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
						...(tool.name !== "edit_media_tags" &&
						tool.name !== "select_search_source"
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
