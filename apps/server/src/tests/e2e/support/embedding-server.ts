import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { implement } from "@orpc/server";
import { createClient } from "@solid-imager/client";
import { aiContract } from "@solid-imager/core/contract";
import { API_PREFIX } from "@solid-imager/core/http";
import { NodeRequest, sendNodeResponse } from "srvx/node";

const contract = {
	embeddingImage: aiContract.embeddingImage,
	embeddingText: aiContract.embeddingText,
	offload: aiContract.offload,
};
const os = implement(contract);
type EmbeddingClient = ReturnType<typeof createClient<typeof contract>>;
type Embedding = ReturnType<EmbeddingClient["embeddingImage"]>;

// The image search and video fixtures use this endpoint. Each database still
// runs its own single/batch jobs, writes, queries and cleanup. Deduplicate only
// the CPU encoder for identical inputs to the same model in this invocation.
export function createEmbeddingHandler(
	backends: ReadonlyMap<`/${string}`, EmbeddingClient>,
) {
	const embeddings = new Map<string, Embedding>();
	const encode = (key: string, run: () => Embedding) => {
		const previous = embeddings.get(key);
		if (previous) return previous;
		const result = run().catch((error) => {
			embeddings.delete(key);
			throw error;
		});
		embeddings.set(key, result);
		return result;
	};
	const handlers = new Map(
		[...backends].map(([prefix, client]) => {
			const router = os.router({
				embeddingImage: os.embeddingImage.handler(async ({ input }) => {
					const hash = createHash("sha256")
						.update(new Uint8Array(await input.file.arrayBuffer()))
						.digest("hex");
					return encode(`image:${hash}`, () => client.embeddingImage(input));
				}),
				embeddingText: os.embeddingText.handler(({ input }) =>
					encode(`text:${input.text}`, () => client.embeddingText(input)),
				),
				offload: os.offload.handler(() => client.offload({})),
			});
			return [prefix, new OpenAPIHandler(router)] as const;
		}),
	);
	return async (request: Request) => {
		const path = new URL(request.url).pathname;
		for (const [prefix, handler] of handlers) {
			if (!path.startsWith(prefix + "/")) continue;
			const { response } = await handler.handle(request, { prefix });
			if (response) return response;
		}
		return new Response(null, { status: 404 });
	};
}

export default async function setup() {
	const ports = process.env.E2E_WORKER_PORTS || process.env.E2E_PORT;
	if (!ports) throw new Error("Missing E2E server ports");
	const token = randomUUID();
	// Only forward to the isolated servers started by the preceding setup.
	const clients = new Map(
		ports.split(",").map(
			(port) =>
				[
					`/${token}/${port}${API_PREFIX}`,
					createClient(contract, {
						url: `http://127.0.0.1:${port}`,
						timeoutMs: 120_000,
					}),
				] as const,
		),
	);
	const handle = createEmbeddingHandler(clients);
	const server = createServer((req, res) => {
		void handle(new NodeRequest({ req, res }))
			.then((response) => sendNodeResponse(res, response))
			.catch((error) => res.destroy(error));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") {
		server.close();
		throw new Error("No E2E embedding server address");
	}
	process.env.E2E_EMBEDDING_URL = `http://127.0.0.1:${address.port}/${token}`;
	return async () => {
		delete process.env.E2E_EMBEDDING_URL;
		const closed = once(server, "close");
		server.close();
		server.closeAllConnections();
		await closed;
	};
}
