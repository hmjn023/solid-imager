import { expect, it, vi } from "vitest";
import { handleMcpRequest } from "~/infrastructure/mcp/http-handler";
import { RealtimeEventBus } from "@solid-imager/backend/events/realtime-event-bus";

let tools: string[] = [];
vi.mock("@solid-imager/backend/mcp/catalog", () => ({
	toolCatalog: new Map(),
}));
vi.mock("@solid-imager/backend/service-registry", () => ({
	services: {
		getConfigService: () => ({ getConfig: () => ({ mcp: { http: tools } }) }),
	},
}));

async function request(
	method: string,
	params: { name?: string; arguments?: { jobId: string } } = {},
) {
	const version = "2026-07-28";
	return handleMcpRequest(
		new Request("http://localhost/api/mcp", {
			method: "POST",
			headers: {
				...(params.name ? { "Mcp-Name": params.name } : {}),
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
						"io.modelcontextprotocol/clientCapabilities": {
							extensions: { "io.modelcontextprotocol/events": {} },
						},
					},
				},
			}),
		}),
		() => {},
	);
}

it("only advertises job events to HTTP jobs_list clients", async () => {
	tools = [];
	expect(await (await request("events/list")).json()).toMatchObject({
		error: { code: -32601 },
	});
	tools = ["jobs_list"];
	const { result } = await (await request("events/list")).json();
	expect(
		result.events.map((event: { name: string }) => event.name).sort(),
	).toEqual(["job.completed", "job.failed"]);
});

it.each(["completed", "failed"] as const)(
	"streams only permitted live job.%s IDs",
	async (status) => {
		tools = ["jobs_list"];
		const jobId = crypto.randomUUID();
		const excluded = crypto.randomUUID();
		const publish = (id: string) =>
			RealtimeEventBus.publishJob(`job-${status}`, {
				jobId: id,
				message: "private",
				error: "private",
			});
		publish(excluded);
		const response = await request("events/stream", {
			name: `job.${status}`,
			arguments: status === "completed" ? { jobId } : undefined,
		});
		if (!response.headers.get("content-type")?.includes("text/event-stream"))
			throw new Error(await response.text());
		if (!response.body) throw new Error("Expected event stream");
		const reader = response.body
			.pipeThrough(new TextDecoderStream())
			.getReader();
		try {
			let text = "";
			async function until(marker: string) {
				while (!text.includes(marker)) {
					const chunk = await reader.read();
					if (chunk.done) throw new Error(text);
					text += chunk.value;
				}
			}
			await until("notifications/events/active");
			if (status === "completed") publish(excluded);
			tools = [];
			publish(excluded);
			await new Promise<void>((resolve) => setImmediate(resolve));
			tools = ["jobs_list"];
			publish(jobId);
			await until("notifications/events/event");
			expect(text).toContain(jobId);
			expect(text).not.toContain(excluded);
			expect(text).not.toContain("private");
		} finally {
			await reader.cancel();
		}
	},
);
