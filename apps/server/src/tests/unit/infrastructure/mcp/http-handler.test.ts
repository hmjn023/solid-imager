import { describe, expect, it, vi } from "vitest";
import { handleMcpRequest } from "~/infrastructure/mcp/http-handler";

let published: string[] = [];
vi.mock("@solid-imager/backend/mcp/catalog", async () => {
	const { oc } = await import("@orpc/contract");
	const { implement } = await import("@orpc/server");
	const { type } = await import("arktype");
	const dummyContract = oc.input(type({})).output(type({ ok: "boolean" }));
	const makeProc = () =>
		implement(dummyContract).handler(async () => ({ ok: true }));
	return {
		toolCatalog: new Map([
			[
				"alpha_read",
				{
					info: {
						name: "alpha_read",
						title: "Alpha",
						description: "Alpha tool",
						group: "alpha",
						webOnly: false,
						inputSchema: { type: "object", properties: {} },
						readOnly: true,
					},
					procedure: makeProc(),
				},
			],
			[
				"beta_read",
				{
					info: {
						name: "beta_read",
						title: "Beta",
						description: "Beta tool",
						group: "beta",
						webOnly: false,
						inputSchema: { type: "object", properties: {} },
						readOnly: true,
					},
					procedure: makeProc(),
				},
			],
		]),
	};
});
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getConfigService: () => ({
			getConfig: () => ({ mcp: { http: published } }),
		}),
	},
}));

async function rpc(method: string, params: Record<string, unknown> = {}) {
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
							name: "test",
							version: "1",
						},
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		}),
		() => {},
	);
	return response.json();
}

describe("HTTP MCP registrar cache invalidation", () => {
	it("invalidates cached tools when the published array is mutated in place and ignores unknown names", async () => {
		published = ["alpha_read", "list_sources"];
		const first = await rpc("tools/list");
		expect(
			first.result.tools.map((tool: { name: string }) => tool.name),
		).toEqual(["alpha_read"]);

		// Mutate the same array reference in place.
		published.push("beta_read");
		const second = await rpc("tools/list");
		expect(
			second.result.tools.map((tool: { name: string }) => tool.name),
		).toEqual(["alpha_read", "beta_read"]);

		published.splice(0, 1);
		const third = await rpc("tools/list");
		expect(
			third.result.tools.map((tool: { name: string }) => tool.name),
		).toEqual(["beta_read"]);
		expect(
			(await rpc("tools/call", { name: "alpha_read", arguments: {} })).error,
		).toBeDefined();
		expect(
			(await rpc("tools/call", { name: "beta_read", arguments: {} })).result
				.structuredContent,
		).toEqual({ ok: true });
	});
});
