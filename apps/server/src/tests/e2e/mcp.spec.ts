import { z } from "zod";
import { apiPathPattern, apiRequest, routeApi } from "./support/api";
import type { APIRequestContext } from "./support/browser";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { McpConfig, McpToolInfo } from "@solid-imager/core/config";
import type { JobDto } from "@solid-imager/core/jobs";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SOURCE_ID,
	E2E_SOURCE_NAME,
	mediaPath,
	getE2eRuntimeDir,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

async function mcpResponse(
	request: APIRequestContext,
	method: string,
	params: object,
) {
	const response = await request.post("/api/mcp", {
		headers: { Accept: "application/json, text/event-stream" },
		data: { jsonrpc: "2.0", id: 1, method, params },
	});
	const text = await response.text();
	const data = response.headers()["content-type"]?.includes("text/event-stream")
		? text
				.split("\n")
				.find((line) => line.startsWith("data:"))
				?.slice(5)
		: text;
	if (!data) throw new Error(`Empty MCP response for ${method}`);
	return JSON.parse(data);
}

async function rpc(request: APIRequestContext, method: string, params: object) {
	const message = await mcpResponse(request, method, params);
	expect(message.error).toBeUndefined();
	return message.result;
}

test("HTTP MCP and default WebMCP expose oRPC tools that edit the same media tags", async ({
	page,
	client: request,
}) => {
	const location = { sourceId: E2E_SOURCE_ID, mediaId: E2E_PRIMARY_MEDIA_ID };
	const init = await rpc(request, "initialize", {
		protocolVersion: "2025-11-25",
		capabilities: {},
		clientInfo: { name: "solid-imager-test", version: "1" },
	});
	expect(init.serverInfo.name).toBe("solid-imager");
	const list = await rpc(request, "tools/list", {});
	const names = [
		"media_aggregate",
		"media_batchGetDetails",
		"media_bulkTag",
		"media_getDetails",
		"media_search",
		"sources_list",
		"tags_dictionaryResolve",
		"tags_list",
	];
	expect(list.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(
		names,
	);
	expect(list.tools).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				name: "sources_list",
				annotations: expect.objectContaining({ readOnlyHint: true }),
			}),
			expect.objectContaining({
				name: "tags_list",
				annotations: expect.objectContaining({ readOnlyHint: true }),
			}),
			expect.objectContaining({
				name: "media_getDetails",
				annotations: expect.objectContaining({ readOnlyHint: true }),
			}),
			expect.objectContaining({
				name: "media_bulkTag",
				annotations: expect.objectContaining({ readOnlyHint: false }),
			}),
		]),
	);
	const call = (name: string, args: object) =>
		rpc(request, "tools/call", { name, arguments: args });
	const sources = await call("sources_list", {});
	expect(sources.structuredContent.result).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ id: E2E_SOURCE_ID, name: E2E_SOURCE_NAME }),
		]),
	);
	const searchInput = {
		sourceId: E2E_SOURCE_ID,
		params: {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "fileName",
						operator: "contains",
						value: E2E_PRIMARY_FILE_NAME,
					},
				],
			},
			limit: 10,
			offset: 0,
		},
	};
	const search = await call("media_search", searchInput);
	expect(search.structuredContent.media).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				id: E2E_PRIMARY_MEDIA_ID,
				mediaSourceId: E2E_SOURCE_ID,
				fileName: E2E_PRIMARY_FILE_NAME,
			}),
		]),
	);
	const restSearch = await apiRequest(request, "media/search", searchInput);
	expect(restSearch.ok()).toBe(true);
	expect(await restSearch.json()).toEqual(search.structuredContent);

	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await expect
		.poll(async () =>
			(await page.webmcp.tools()).map((tool) => tool.name).sort(),
		)
		.toEqual(
			names
				.filter((name) => name !== "media_getDetails")
				.concat("get_current_view", "open_media")
				.sort(),
		);
	const tagName = "e2e-mcp-tag";
	const create = await apiRequest(request, "tags/create", { name: tagName });
	expect(create.ok()).toBe(true);
	const { id } = await create.json();
	try {
		const tags = await page.webmcp.callTool("tags_list", {});
		expect(tags).toEqual(
			expect.arrayContaining([expect.objectContaining({ id, name: tagName })]),
		);
		expect(
			await page.webmcp.callTool("media_bulkTag", {
				mediaSourceId: E2E_SOURCE_ID,
				mediaIds: [E2E_PRIMARY_MEDIA_ID],
				tagsToAdd: [id],
				tagsToRemove: [],
			}),
		).toEqual({ success: true });
		const details = await call("media_getDetails", location);
		expect(
			details.structuredContent.tags.filter(
				(tag: { id: string }) => tag.id === id,
			),
		).toEqual([
			expect.objectContaining({ id, name: tagName, type: "positive" }),
		]);
		expect(
			(
				await call("media_bulkTag", {
					mediaSourceId: E2E_SOURCE_ID,
					mediaIds: [E2E_PRIMARY_MEDIA_ID],
					tagsToAdd: [],
					tagsToRemove: [id],
				})
			).structuredContent,
		).toEqual({ success: true });
		const updated = await page.webmcp.callTool("open_media", location);
		const removed = z
			.object({
				id: z.literal(E2E_PRIMARY_MEDIA_ID),
				tags: z.object({ items: z.array(z.object({ id: z.string() })) }),
			})
			.parse(updated);
		expect(removed.tags.items.map((item) => item.id)).not.toContain(id);
	} finally {
		const cleanup = await apiRequest(request, "tags/delete", { id });
		expect(cleanup.ok()).toBe(true);
	}
});

test("HTTP MCP rejects untrusted browser origins", async ({
	client: request,
}) => {
	const response = await request.post("/api/mcp", {
		headers: { Origin: "https://untrusted.example" },
		data: {},
	});
	expect(response.status()).toBe(403);
});

test("HTTP MCP serves per-request tool discovery without a legacy handshake", async ({
	client: request,
}) => {
	const version = "2026-07-28";
	const response = await request.post("/api/mcp", {
		headers: {
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": version,
			"Mcp-Method": "tools/list",
		},
		data: {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
			params: {
				_meta: {
					"io.modelcontextprotocol/protocolVersion": version,
					"io.modelcontextprotocol/clientInfo": {
						name: "solid-imager-test",
						version: "1",
					},
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		},
	});
	expect(response.status()).toBe(200);
	expect((await response.json()).result.tools).toContainEqual(
		expect.objectContaining({ name: "media_bulkTag" }),
	);
});

test("WebMCP opens images, inspects the current view, and protects open dialogs", async ({
	page,
}) => {
	await page.goto("/search");
	await waitForAppHydration(page);
	await expect(
		page.getByRole("link", { name: new RegExp(E2E_PRIMARY_FILE_NAME) }),
	).toBeVisible();
	await expect
		.poll(async () =>
			(await page.webmcp.tools()).some((tool) => tool.name === "open_media"),
		)
		.toBe(true);
	const tools = await page.webmcp.tools();
	expect(
		tools.find((tool) => tool.name === "open_media")?.annotations?.readOnly,
	).not.toBe(true);
	expect(await page.webmcp.callTool("get_current_view")).toMatchObject({
		view: "search",
		ready: true,
	});
	// Leave the detail page after its job-event subscription has opened.
	const [, opened] = await Promise.all([
		page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname === "/api/jobs/events" &&
				response.ok() &&
				response.headers()["content-type"]?.startsWith("text/event-stream") ===
					true,
		),
		page.webmcp.callTool("open_media", {
			sourceId: E2E_SOURCE_ID,
			mediaId: E2E_PRIMARY_MEDIA_ID,
		}),
	]);
	expect(opened).toMatchObject({ view: "media", id: E2E_PRIMARY_MEDIA_ID });
	await expect(
		page.getByRole("heading", { name: E2E_PRIMARY_FILE_NAME, exact: true }),
	).toBeVisible();
	expect(
		await page.webmcp.callTool("open_media", {
			sourceId: "bad",
			mediaId: "bad",
		}),
	).toMatchObject({ code: "INVALID_INPUT", retryable: false });
	await expect(
		page
			.getByRole("region", { name: "通知", exact: true })
			.getByText("AI: 画像の詳細を表示できませんでした", { exact: true }),
	).toBeVisible();
	await page.goto("/search");
	await waitForAppHydration(page);
	await expect
		.poll(async () =>
			(await page.webmcp.tools()).some((tool) => tool.name === "open_media"),
		)
		.toBe(true);
	await page.getByRole("button", { name: /^検索フィルター/ }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	const url = page.url();
	expect(
		await page.webmcp.callTool("open_media", {
			sourceId: E2E_SOURCE_ID,
			mediaId: E2E_PRIMARY_MEDIA_ID,
		}),
	).toMatchObject({ code: "VIEW_BUSY" });
	await expect(page).toHaveURL(url);
	await expect(dialog).toBeVisible();
});

test("media_search returns the same dates and cursor over HTTP, MCP and WebMCP", async ({
	page,
	client: request,
}) => {
	const current = await apiRequest(request, "config/get", {});
	const initial: McpConfig = (await current.json()).mcp;
	const input = {
		sourceId: E2E_SOURCE_ID,
		params: { limit: 1, pagination: "cursor" },
	};
	try {
		const enabled = await apiRequest(request, "config/update", {
			mcp: { http: ["media_search"], web: ["media_search"] },
		});
		expect(enabled.ok()).toBe(true);
		const response = await apiRequest(request, "media/search", input);
		expect(response.ok()).toBe(true);
		const expected = await response.json();
		expect(expected.media).toHaveLength(1);
		expect(expected.media[0].createdAt).toEqual(expect.any(String));
		expect(expected.nextCursor).toMatchObject({ id: expected.media[0].id });

		const list = await rpc(request, "tools/list", {});
		expect(list.tools).toMatchObject([
			{
				name: "media_search",
				outputSchema: {
					properties: {
						media: {
							items: {
								properties: {
									createdAt: { type: "string", format: "date-time" },
								},
							},
						},
					},
				},
			},
		]);
		const result = await rpc(request, "tools/call", {
			name: "media_search",
			arguments: input,
		});
		expect(result.structuredContent).toEqual(expected);
		await page.goto("/search");
		await waitForAppHydration(page);
		await expect
			.poll(async () => (await page.webmcp.tools()).map((tool) => tool.name))
			.toEqual(["media_search"]);
		expect(await page.webmcp.callTool("media_search", input)).toEqual(expected);
	} finally {
		const restored = await apiRequest(request, "config/update", {
			mcp: initial,
		});
		expect(restored.ok()).toBe(true);
	}
});

test("settings publish oRPC data tools independently and revoke cached calls", async ({
	page,
	client: request,
}) => {
	const config = async (action: string, input?: Record<string, unknown>) => {
		const response = await apiRequest(request, `config/${action}`, input);
		expect(response.ok()).toBe(true);
		return await response.json();
	};
	const initial: McpConfig = (await config("get")).mcp;
	const catalog: McpToolInfo[] = await config("mcpCatalog");
	const candidates = catalog
		.filter((tool) => !tool.webOnly)
		.map((tool) => tool.name)
		.sort();
	expect(candidates.length).toBeGreaterThan(100);
	expect(candidates).toEqual(
		expect.arrayContaining([
			"tags_list",
			"media_search",
			"jobs_retry",
			"authors_create",
		]),
	);
	for (const excluded of [
		"media_getContent",
		"media_upload",
		"sources_events",
		"jobs_downloadArtifact",
		"utils_fetchUrl",
		"config_update",
		"config_callWebTool",
		"open_media",
	]) {
		expect(candidates).not.toContain(excluded);
	}
	try {
		await config("update", { mcp: { http: candidates, web: [] } });
		const all = await rpc(request, "tools/list", {});
		expect(all.tools).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "tags_list",
					annotations: expect.objectContaining({ readOnlyHint: true }),
				}),
			]),
		);
		expect(all.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(
			candidates,
		);
		const tags = await rpc(request, "tools/call", {
			name: "tags_list",
			arguments: {},
		});
		expect(tags.isError).not.toBe(true);
		expect(JSON.parse(tags.content[0].text)).toEqual(expect.any(Array));
		await config("update", { mcp: { http: [] } });
		expect((await rpc(request, "tools/list", {})).tools).toEqual([]);
		await page.goto("/config");
		await waitForAppHydration(page);
		const category = page.getByRole("tab", { name: /MCP/ });
		await category.click();
		await page
			.getByRole("textbox", { name: "ツールを絞り込む" })
			.fill("jobs_list");
		const http = page.getByRole("checkbox", { name: "HTTP MCP jobs_list" });
		const web = page.getByRole("checkbox", { name: "WebMCP jobs_list" });
		await expect(http).not.toBeChecked();
		await web.press("Space");
		await expect(web).toBeChecked();
		await page.getByRole("button", { name: "変更を保存" }).click();
		await expect
			.poll(async () => (await page.webmcp.tools()).map((t) => t.name))
			.toEqual(["jobs_list"]);
		expect((await rpc(request, "tools/list", {})).tools).toEqual([]);
		expect(await page.webmcp.callTool("jobs_list", { limit: 1 })).toMatchObject(
			{ items: expect.any(Array) },
		);
		expect(new URL(page.url()).pathname).toBe("/config");
		await page.reload();
		await category.click();
		await page
			.getByRole("textbox", { name: "ツールを絞り込む" })
			.fill("jobs_list");
		await expect(web).toBeChecked();
		await web.press("Space");
		await expect(web).not.toBeChecked();
		await page
			.locator("label")
			.filter({ hasText: "HTTP MCP jobs_list" })
			.click();
		await expect(http).toBeChecked();
		await page.getByRole("button", { name: "変更を保存" }).click();
		await expect
			.poll(async () =>
				(await rpc(request, "tools/list", {})).tools.map(
					(t: { name: string }) => t.name,
				),
			)
			.toEqual(["jobs_list"]);
		await expect
			.poll(async () => (await page.webmcp.tools()).map((t) => t.name))
			.toEqual([]);
		const saved = JSON.parse(
			await readFile(path.join(getE2eRuntimeDir(), "config.json"), "utf8"),
		);
		expect(saved.mcp).toEqual({ http: ["jobs_list"], web: [] });
		expect(
			(
				await rpc(request, "tools/call", {
					name: "jobs_list",
					arguments: { limit: 1 },
				})
			).structuredContent,
		).toMatchObject({ items: expect.any(Array) });
		const denied = await apiRequest(request, "config/callWebTool", {
			name: "jobs_list",
			arguments: {},
		});
		expect(denied.status()).toBe(404);
		for (const name of [
			"list_sources",
			"find_tags",
			"search_media_capture_snapshot",
		]) {
			const revoked = await apiRequest(request, "config/callWebTool", {
				name,
				arguments: {},
			});
			expect(revoked.status()).toBe(404);
		}
		await config("update", {
			mcp: { http: ["config_update", "open_media"], web: ["config_update"] },
		});
		expect(
			(
				await mcpResponse(request, "tools/call", {
					name: "jobs_list",
					arguments: {},
				})
			).error,
		).toBeDefined();
		expect((await rpc(request, "tools/list", {})).tools).toEqual([]);
		expect(await config("webTools")).toEqual([]);
	} finally {
		await config("update", { mcp: initial });
	}
});

test("an opted-in WebMCP tool selects a source in the open search filters", async ({
	browserHealth,
	page,
	client: request,
}) => {
	// The existing workspace has disabled buttons with tooltips in development.
	browserHealth.allowConsole(
		/^\[ui-sdk\] tooltip#[^:]+: The trigger is a disabled button, which keyboard users can't reach,/,
	);
	const name = "select_search_source";
	const toolNames = async () =>
		(await page.webmcp.tools()).map((tool) => tool.name);
	const config = await apiRequest(request, "config/get");
	expect(config.ok()).toBe(true);
	const initial: McpConfig = (await config.json()).mcp;

	await page.goto("/config");
	await waitForAppHydration(page);
	await page.getByRole("tab", { name: /MCP/ }).click();
	await page.getByRole("textbox", { name: "ツールを絞り込む" }).fill(name);
	const web = page.getByRole("checkbox", { name: `WebMCP ${name}` });
	await expect(web).toBeVisible();
	await expect(web).not.toBeChecked();
	await expect(
		page.getByRole("checkbox", { name: `HTTP MCP ${name}` }),
	).toHaveCount(0);

	try {
		await web.press("Space");
		await page.getByRole("button", { name: "変更を保存" }).click();
		await expect
			.poll(async () => {
				const response = await apiRequest(request, "config/get");
				const { mcp } = await response.json();
				return mcp.web;
			})
			.toContain(name);

		await page.goto("/search");
		await waitForAppHydration(page);
		await expect.poll(toolNames).toContain(name);
		await expect
			.poll(() => page.webmcp.callTool("get_current_view"))
			.toMatchObject({ view: "search", ready: true });
		expect(
			await page.webmcp.callTool(name, { sourceId: E2E_SOURCE_ID }),
		).toMatchObject({ code: "SEARCH_FILTERS_CLOSED" });
		await page.getByRole("button", { name: /^検索フィルター/ }).click();
		const dialog = page.getByRole("dialog", { name: "検索フィルター" });
		const source = dialog.getByRole("combobox", { name: "メディアソース" });
		await expect(source).toContainText("すべてのソース");
		const published = await toolNames();
		for (const generic of ["snapshot", "query", "act"]) {
			expect(published).not.toContain(generic);
		}

		await dialog
			.getByRole("button", { name: "プリセットに保存", exact: true })
			.click();
		const preset = page.getByRole("dialog", { name: "現在の検索条件を保存" });
		await expect(preset).toBeVisible();
		expect(
			await page.webmcp.callTool(name, { sourceId: E2E_SOURCE_ID }),
		).toMatchObject({ code: "VIEW_BUSY" });
		await preset
			.getByRole("button", { name: "キャンセル", exact: true })
			.click();
		await expect(preset).toBeHidden();
		await expect(source).toContainText("すべてのソース");

		expect(
			await page.webmcp.callTool(name, { sourceId: E2E_SOURCE_ID }),
		).toEqual({
			sourceId: E2E_SOURCE_ID,
		});
		await expect(source).toContainText(E2E_SOURCE_NAME);
		expect(
			await page.webmcp.callTool(name, { sourceId: "invalid" }),
		).toMatchObject({
			code: "INVALID_INPUT",
		});
		expect(
			await page.webmcp.callTool(name, { sourceId: crypto.randomUUID() }),
		).toMatchObject({ code: "SOURCE_NOT_FOUND" });
		await expect(source).toContainText(E2E_SOURCE_NAME);
		expect(await page.webmcp.callTool(name, { sourceId: null })).toEqual({
			sourceId: null,
		});
		await expect(source).toContainText("すべてのソース");
		await expect(dialog).toBeVisible();
	} finally {
		const response = await apiRequest(request, "config/update", {
			mcp: initial,
		});
		expect(response.ok()).toBe(true);
	}
	await page.reload();
	await waitForAppHydration(page);
	await expect.poll(toolNames).toContain("get_current_view");
	expect(await toolNames()).not.toContain(name);
});

test("CCIP WebMCP follows the returned job only when requested", async ({
	page,
	client: request,
	browserHealth,
}) => {
	browserHealth.allowRequestFailure(
		apiPathPattern("jobs/processingSummary"),
		"net::ERR_ABORTED",
	);
	test.setTimeout(120_000);
	const tool = "ai_startCcipExtraction";
	const settings = await apiRequest(request, "config/get");
	const original: McpConfig = (await settings.json()).mcp;
	const publish = (web: string[]) =>
		apiRequest(request, "config/update", { mcp: { web } });
	// Leave the two unprocessed images used by the native CCIP flow untouched.
	const found = await apiRequest(request, "media/search", {
		sourceId: E2E_SOURCE_ID,
		params: {
			condition: {
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "fileName",
						operator: "contains",
						value: "e2e-scroll-0001.png",
					},
				],
			},
			limit: 1,
			offset: 0,
		},
	});
	expect(found.ok()).toBe(true);
	const [target] = (await found.json()).media;
	const input = { mediaSourceId: E2E_SOURCE_ID, mediaId: target.id };
	const waitForTool = () =>
		expect
			.poll(async () =>
				(await page.webmcp.tools()).some((item) => item.name === tool),
			)
			.toBe(true);
	try {
		expect((await publish([...original.web, tool])).ok()).toBe(true);
		await page.goto("/config");
		await waitForTool();
		const checkpoint = browserHealth.requestCheckpoint();
		expect(
			await page.webmcp.callTool(tool, { ...input, showJob: true }),
		).toMatchObject({ code: "VIEW_BUSY" });
		expect(
			browserHealth.apiRequestCountPathSince(
				checkpoint,
				"/api/config/mcp/web-tools/calls",
			),
		).toBe(0);
		const jobResult = z.looseObject({ jobId: z.string() });
		const dataOnly = jobResult.parse(await page.webmcp.callTool(tool, input));
		expect(dataOnly).toMatchObject({
			success: true,
			jobId: expect.any(String),
		});
		// Active requests for the same media coalesce. History needs two runs.
		await expect
			.poll(
				async () => {
					const response = await apiRequest(request, "jobs/get", {
						id: dataOnly.jobId,
					});
					expect(response.ok()).toBe(true);
					const job: JobDto = await response.json();
					return job.status;
				},
				{ timeout: 60_000 },
			)
			.toBe("completed");
		await expect(page).toHaveURL(/\/config$/);
		await page.goto(mediaPath());
		await waitForTool();
		const result = jobResult.parse(
			await page.webmcp.callTool(tool, {
				...input,
				showJob: true,
			}),
		);
		expect(result).toMatchObject({ success: true, jobId: expect.any(String) });
		expect(result).not.toHaveProperty("presentation");
		expect(result.jobId).not.toBe(dataOnly.jobId);
		const inspector = page.locator('[aria-label="ジョブの詳細"]:visible');
		await expect(page).toHaveURL(
			new RegExp("/jobs\\?jobId=" + result.jobId + "$"),
		);
		await expect(inspector).toHaveAttribute("data-job-id", result.jobId);
		expect(await page.webmcp.callTool("get_current_view")).toMatchObject({
			view: "jobs",
			job: { id: result.jobId, type: "extract_ccip_vector" },
		});
		const earlierJob = page.getByRole("button", {
			name: new RegExp("ジョブ " + dataOnly.jobId + "$"),
		});
		await earlierJob.click();
		await expect(inspector).toHaveAttribute("data-job-id", dataOnly.jobId);
		await page.goBack();
		await expect(inspector).toHaveAttribute("data-job-id", result.jobId);

		// Even when this page of the list contains no target, open the linked inspector by ID.
		await routeApi(page, "jobs/list", (route) =>
			route.fulfill({ json: { items: [], total: 0 } }),
		);
		await page.setViewportSize({ width: 375, height: 740 });
		await page.reload();
		await expect(inspector).toHaveAttribute("data-job-id", result.jobId);
		await expect(inspector).toBeInViewport();
		await page.unroute(apiPathPattern("jobs/list"));
		await page.setViewportSize({ width: 1280, height: 800 });
		await waitForTool();
		const acknowledged = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		await routeApi(page, "config/callWebTool", async (route) => {
			const response = await route.fetch();
			acknowledged.resolve();
			await release.promise;
			await route.fulfill({ response });
		});
		const pending = page.webmcp.callTool(tool, { ...input, showJob: true });
		try {
			await acknowledged.promise;
			// Leaving Jobs disposes the list, job types, and inspector queries.
			browserHealth.allowRequestFailure(
				apiPathPattern("jobs/list"),
				"net::ERR_ABORTED",
			);
			for (const read of ["jobs/get", "jobs/types"])
				browserHealth.allowRequestFailure(
					apiPathPattern(read),
					"net::ERR_ABORTED",
				);
			await page
				.getByRole("link", { name: "設定", exact: true })
				.first()
				.click();
			await expect(page).toHaveURL(/\/config$/);
		} finally {
			release.resolve();
		}
		expect(await pending).toMatchObject({
			success: true,
			jobId: expect.any(String),
			presentation: "unconfirmed",
		});
		await expect(page).toHaveURL(/\/config$/);
	} finally {
		expect((await publish(original.web)).ok()).toBe(true);
	}
});
