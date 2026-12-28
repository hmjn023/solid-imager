import { GenerationError } from "./errors";
import { type } from "arktype";
import { readOriginalMediaFile } from "../services/media-files";

const envelope = type({
	"id?": "string",
	"result?": {
		"isError?": "boolean",
		"structuredContent?": "unknown",
		"content?": "unknown",
	},
	"error?": "unknown",
});
const transfer = type({ transfer_id: "string" });
const uploaded = type({ input: "string" });
export function comfyClient(
	endpoint = process.env.COMFY_MCP_URL,
	token = process.env.COMFY_MCP_TOKEN,
) {
	if (!endpoint || !token)
		throw new GenerationError("COMFY_MCP_URL / COMFY_MCP_TOKEN");
	const url = new URL(endpoint);
	if (
		!["https:", "http:"].includes(url.protocol) ||
		url.username ||
		url.password
	)
		throw new GenerationError("COMFY_MCP_URL");
	async function request(target: URL, init: RequestInit) {
		const headers = new Headers(init.headers);
		headers.set("Authorization", "Bearer " + token);
		const response = await fetch(target, {
			...init,
			headers,
			redirect: "error",
			signal: AbortSignal.timeout(60000),
		});
		if (!response.ok)
			throw new GenerationError("comfy-mcp HTTP " + response.status);
		return response;
	}
	async function call(name: string, args: object): Promise<unknown> {
		const id = crypto.randomUUID();
		const version = "2026-07-28";
		const response = await request(url, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				"MCP-Protocol-Version": version,
				"Mcp-Method": "tools/call",
				"Mcp-Name": name,
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id,
				method: "tools/call",
				params: {
					name,
					arguments: args,
					_meta: {
						"io.modelcontextprotocol/protocolVersion": version,
						"io.modelcontextprotocol/clientCapabilities": {},
						"io.modelcontextprotocol/clientInfo": {
							name: "solid-imager",
							version: "1",
						},
					},
				},
			}),
		});
		const text = await response.text();
		const messages = response.headers
			.get("content-type")
			?.includes("text/event-stream")
			? text
					.split(/\r?\n\r?\n/)
					.map((event) =>
						event
							.split(/\r?\n/)
							.filter((line) => line.startsWith("data:"))
							.map((line) => line.slice(5).trimStart())
							.join("\n"),
					)
					.filter(Boolean)
			: [text];
		for (const raw of messages) {
			const parsed = envelope.assert(JSON.parse(raw));
			if (parsed.id !== id) continue;
			if (!parsed.result || parsed.result.isError)
				throw new GenerationError("comfy-mcp: " + name);
			return parsed.result.structuredContent;
		}
		throw new GenerationError("comfy-mcp: " + name + " response missing");
	}
	async function upload(ref: { sourceId: string; mediaId: string }) {
		const original = await readOriginalMediaFile(ref.sourceId, ref.mediaId);
		if (original.error) throw new GenerationError(original.message);
		const ext = new Map([
			["image/png", "png"],
			["image/jpeg", "jpg"],
			["image/webp", "webp"],
		]).get(original.contentType);
		if (!ext) {
			await original.close();
			throw new GenerationError("Unsupported reference format");
		}
		const name = ref.mediaId + "." + ext;
		try {
			const body = original.file.stream();
			if (original.file.size <= 512 * 1024) {
				const data = Buffer.from(
					await new Response(body).arrayBuffer(),
				).toString("base64");
				return uploaded.assert(
					await call("upload_file", {
						name,
						mime_type: original.contentType,
						data_base64: data,
					}),
				).input;
			}
			const target = new URL("./uploads", url);
			target.searchParams.set("name", name);
			const init = {
				method: "POST",
				headers: { "Content-Type": original.contentType },
				duplex: "half",
				body,
			};
			const result = transfer.assert(
				await (await request(target, init)).json(),
			);
			return uploaded.assert(await call("upload_file", result)).input;
		} finally {
			await original.close().catch(() => undefined);
		}
	}
	return {
		call,
		upload,
		artifact: (id: string) =>
			request(new URL("./artifacts/" + encodeURIComponent(id), url), {}),
	};
}
