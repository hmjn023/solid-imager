import {
	createMcpHandler,
	hostHeaderValidationResponse,
	localhostAllowedHostnames,
	McpServer,
	originValidationResponse,
} from "@modelcontextprotocol/server";
import { McpRegistrar } from "@orpc/mcp";
import { schemaConverter } from "@solid-imager/backend/api/schema-converter";
import { services } from "@solid-imager/backend/service-registry";
import { resolvePublicOrigin } from "../api/public-origin";
import { createJobEvents } from "./job-events";
import { toolCatalog } from "@solid-imager/backend/mcp/catalog";
import type { AnyProcedure } from "@orpc/server";

const allowedHosts = [
	...localhostAllowedHostnames(),
	...(process.env.MCP_ALLOWED_HOSTS ?? "")
		.split(",")
		.map((host) => host.trim())
		.filter(Boolean),
];

function makeRegistrar(names: string[]) {
	const router: Record<string, AnyProcedure> = {};
	for (const [name, tool] of toolCatalog) {
		if (tool.procedure && names.includes(name)) router[name] = tool.procedure;
	}
	return new McpRegistrar(router, {
		converters: [schemaConverter],
	});
}
let cached:
	| { names: string[]; registrar: ReturnType<typeof makeRegistrar> }
	| undefined;
const httpTools = () => services.getConfigService().getConfig().mcp.http;
const jobEvents = createJobEvents(() => httpTools().includes("jobs_list"));

const handler = createMcpHandler(async ({ requestInfo }) => {
	if (!requestInfo) throw new Error("HTTP MCP requires request information");
	const names = httpTools();
	const server = new McpServer(
		{ name: "solid-imager", version: "0.0.0" },
		{
			capabilities: { tools: {} },
			extensions: names.includes("jobs_list") ? [jobEvents] : [],
		},
	);
	if (cached?.names !== names)
		cached = { names, registrar: makeRegistrar(names) };
	await cached.registrar.register(server, {
		context: {
			headers: requestInfo.headers,
			mediaOrigin: resolvePublicOrigin(requestInfo),
		},
	});
	return server;
});

export function handleMcpRequest(request: Request, initialize: () => void) {
	const rejected =
		hostHeaderValidationResponse(request, allowedHosts) ??
		originValidationResponse(request, allowedHosts);
	if (rejected) return rejected;
	initialize();
	return handler.fetch(request);
}
