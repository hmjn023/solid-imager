import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";
import {
	DrizzleCharacterRepository,
	DrizzleSourceRepository,
	IpRepository,
	MediaRepository,
	TagRepository,
} from "@solid-imager/backend/db/repositories";
import { services } from "@solid-imager/backend/service-registry";
import { defaultAppConfig } from "@solid-imager/core/config";
import {
	characterIps,
	characters,
	ips,
	mediaCharacters,
	mediaIps,
	medias,
	mediaSources,
	mediaTags,
	tagDictionaryTags,
	tags,
} from "@solid-imager/db/schema";
import { handleMcpRequest } from "~/infrastructure/mcp/http-handler";

const SOURCE_ID = "99999999-9999-4999-8999-000000000001";
const MEDIA_ID = "99999999-9999-4999-8999-000000000002";
const TAG_ID = "99999999-9999-4999-8999-000000000003";
const CHAR_ID = "99999999-9999-4999-8999-000000000004";
const DIRECT_IP_ID = "99999999-9999-4999-8999-000000000005";
const CHAR_IP_ID = "99999999-9999-4999-8999-000000000006";

async function callMcp(method: string, params: Record<string, unknown> = {}) {
	const version = "2026-07-28";
	const response = await handleMcpRequest(
		new Request("http://localhost/api/mcp", {
			method: "POST",
			headers: {
				...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
				Host: "localhost",
				Accept: "application/json, text/event-stream",
				"Content-Type": "application/json",
				"MCP-Protocol-Version": version,
				"Mcp-Method": method,
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method,
				params: {
					...params,
					_meta: {
						"io.modelcontextprotocol/protocolVersion": version,
						"io.modelcontextprotocol/clientInfo": {
							name: "mcp-read-tools-test",
							version: "1",
						},
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		}),
		() => {},
	);
	expect(response.status).toBe(200);
	return response.json();
}

describe("HTTP MCP read tools end-to-end", () => {
	beforeEach(async () => {
		services.reset();
		services.registerMediaRepository(MediaRepository);
		services.registerSourceRepository(DrizzleSourceRepository);
		services.registerTagRepository(TagRepository);
		services.registerCharacterRepository(DrizzleCharacterRepository);
		services.registerIpRepository(IpRepository);
		services.registerConfigService({
			getConfig: () => ({
				...defaultAppConfig,
				mcp: {
					...defaultAppConfig.mcp,
					http: [
						"tags_dictionaryResolve",
						"media_aggregate",
						"media_batchGetDetails",
					],
				},
			}),
			updateConfig: async () => {},
			onChange: () => {},
		});

		await db.insert(mediaSources).values({
			id: SOURCE_ID,
			name: "MCP Read Tools Source",
			type: "local",
			connectionInfo: { path: "/tmp/mcp-read-tools" },
		});
		await db.insert(medias).values({
			id: MEDIA_ID,
			mediaSourceId: SOURCE_ID,
			filePath: "mcp-sample.png",
			fileName: "mcp-sample.png",
			mediaType: "image",
			width: 512,
			height: 512,
			fileSize: 1024,
			status: "active",
		});
		await db.insert(tags).values({
			id: TAG_ID,
			name: "mcp_tag_sky",
			source: "manual",
		});
		await db.insert(mediaTags).values({
			mediaId: MEDIA_ID,
			tagId: TAG_ID,
			tagType: "positive",
			source: "danbooru",
		});
		await db.insert(characters).values({
			id: CHAR_ID,
			name: "mcp_char_heroine",
			source: "manual",
		});
		await db.insert(ips).values([
			{ id: DIRECT_IP_ID, name: "mcp_direct_ip", source: "manual" },
			{ id: CHAR_IP_ID, name: "mcp_char_ip", source: "manual" },
		]);
		await db.insert(characterIps).values({
			characterId: CHAR_ID,
			ipId: CHAR_IP_ID,
			source: "dictionary",
		});
		await db.insert(mediaCharacters).values({
			mediaId: MEDIA_ID,
			characterId: CHAR_ID,
			source: "danbooru",
		});
		await db.insert(mediaIps).values({
			mediaId: MEDIA_ID,
			ipId: DIRECT_IP_ID,
			source: "danbooru",
		});
		await db.insert(tagDictionaryTags).values({
			name: "mcp_dict_heroine",
			category: 4,
			postCount: 500,
			japanese: "MCPヒロイン",
			aliases: ["mcp_heroine_alias"],
			searchText: "mcp_dict_heroine mcp_heroine_alias MCPヒロイン",
		});
	});

	afterEach(async () => {
		await db.delete(mediaSources).where(eq(mediaSources.id, SOURCE_ID));
		await db.delete(characters).where(eq(characters.id, CHAR_ID));
		await db.delete(ips).where(eq(ips.id, DIRECT_IP_ID));
		await db.delete(ips).where(eq(ips.id, CHAR_IP_ID));
		await db.delete(tags).where(eq(tags.id, TAG_ID));
		await db
			.delete(tagDictionaryTags)
			.where(eq(tagDictionaryTags.name, "mcp_dict_heroine"));
		services.reset();
	});

	it("serves tags_dictionaryResolve, media_aggregate, and media_batchGetDetails over handleMcpRequest", async () => {
		const listed = await callMcp("tools/list");
		const toolNames = listed.result.tools
			.map((tool: { name: string }) => tool.name)
			.sort();
		expect(toolNames).toEqual([
			"media_aggregate",
			"media_batchGetDetails",
			"tags_dictionaryResolve",
		]);

		const resolved = await callMcp("tools/call", {
			name: "tags_dictionaryResolve",
			arguments: { names: ["mcp_heroine_alias", "mcp_nonexistent_tag"] },
		});
		expect(resolved.error).toBeUndefined();
		expect(resolved.result.structuredContent).toMatchObject({
			results: [
				{
					input: "mcp_heroine_alias",
					status: "matched",
					matchKind: "alias",
					entry: { name: "mcp_dict_heroine" },
				},
				{
					input: "mcp_nonexistent_tag",
					status: "not_found",
				},
			],
		});

		const aggregated = await callMcp("tools/call", {
			name: "media_aggregate",
			arguments: { sourceId: SOURCE_ID },
		});
		expect(aggregated.error).toBeUndefined();
		expect(aggregated.result.structuredContent).toMatchObject({
			totalMedia: 1,
			tags: {
				totalDistinct: 1,
				items: [{ id: TAG_ID, name: "mcp_tag_sky", mediaCount: 1 }],
			},
			characters: {
				totalDistinct: 1,
				items: [{ id: CHAR_ID, name: "mcp_char_heroine", mediaCount: 1 }],
			},
			ips: {
				totalDistinct: 1,
				items: [{ id: DIRECT_IP_ID, name: "mcp_direct_ip", mediaCount: 1 }],
			},
		});

		const batched = await callMcp("tools/call", {
			name: "media_batchGetDetails",
			arguments: {
				items: [{ sourceId: SOURCE_ID, mediaId: MEDIA_ID }],
			},
		});
		expect(batched.error).toBeUndefined();
		expect(batched.result.structuredContent).toMatchObject({
			results: [
				{
					sourceId: SOURCE_ID,
					mediaId: MEDIA_ID,
					status: "found",
					media: {
						id: MEDIA_ID,
						tags: [{ id: TAG_ID, name: "mcp_tag_sky", source: "danbooru" }],
						characters: [
							{
								id: CHAR_ID,
								name: "mcp_char_heroine",
								linkSource: "danbooru",
								ips: [
									{
										id: CHAR_IP_ID,
										name: "mcp_char_ip",
										linkSource: "dictionary",
									},
								],
							},
						],
						ips: [
							{
								id: DIRECT_IP_ID,
								name: "mcp_direct_ip",
								linkSource: "danbooru",
							},
						],
					},
				},
			],
		});
	});
});
