import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

/** Only create files. Registration, indexing and thumbnail publication use the normal backend. */
export async function writeProbeImage(path: string, name: "lagoon" | "sunset") {
	await mkdir(path, { recursive: true });
	const color = name === "lagoon" ? "#08766a" : "#d46030";
	const fileName = name + ".png";
	const file = join(path, fileName);
	await sharp(
		Buffer.from(
			`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="${color}"/><circle cx="636" cy="220" r="114" fill="#ffe5a1"/><path d="M0 500 L300 166 L760 640 H0Z" fill="#102a3f"/><path d="M0 580 L960 330 V640 H0Z" fill="#5cabb1"/></svg>`,
		),
	)
		.png()
		.toFile(file);
}

// Two independent API mounts and one unavailable profile, all on loopback.
export async function startConnectionProbe(directory: string) {
	const hits = new Set<string>();
	const mount = async (name: string, width: number) => {
		let streams = 0;
		const sourceId = crypto.randomUUID();
		const image = await sharp({
			create: { width, height: 8, channels: 3, background: "#08766a" },
		})
			.png()
			.toBuffer();
		return Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(request) {
				const [, id, api, resource] = new URL(request.url).pathname.split("/");
				if (api !== "api" || id === "offline") {
					hits.add("offline");
					return new Response(null, { status: 503 });
				}
				if (id !== name) return new Response(null, { status: 404 });
				hits.add(id + "/" + resource);
				const path = new URL(request.url).pathname;
				if (name === "A" && resource === "sources") {
					if (path.endsWith("/events")) {
						// Drop the stream between progress and completion. Reconnection has no replay.
						const status =
							++streams === 1
								? "event: message\ndata: " +
									JSON.stringify({
										event: "source-sync-status",
										data: {
											mediaSourceId: sourceId,
											status: "syncing",
											progress: { processed: 1, total: 2 },
										},
									}) +
									"\n\n"
								: "";
						return new Response(status + "event: close\n\n", {
							headers: { "Content-Type": "text/event-stream" },
						});
					}
					if (path.endsWith("/sources")) {
						if (streams >= 2) hits.add("A/reconnected");
						return Response.json([
							{
								id: sourceId,
								name: "Reconnect",
								type: "local",
								description: null,
								connectionInfo: { path: "/fixture" },
								syncStatus: "idle",
							},
						]);
					}
				}
				if (path.endsWith("/content"))
					return new Response(image, {
						headers: { "Content-Type": "image/png" },
					});
				if (path.endsWith("/jobs/events"))
					return new Response(
						"event: message\ndata: " +
							JSON.stringify({
								event: "job-cancelled",
								data: { jobId: name },
							}) +
							"\n\nevent: close\n\n",
						{ headers: { "Content-Type": "text/event-stream" } },
					);
				if (resource === "config") return Response.json({ version: "1.0.0" });
				if (resource === "projects")
					return Response.json([
						{
							id: crypto.randomUUID(),
							name: id,
							description: null,
							createdAt: new Date(),
							updatedAt: new Date(),
							archivedAt: null,
						},
					]);
				if (resource === "jobs") return Response.json({ active: 0, failed: 0 });
				return Response.json([]);
			},
		});
	};
	const a = await mount("A", 11);
	const b = await mount("B", 22);
	const servers = ["A", "B", "offline"].map((id) => ({
		id,
		name: id,
		baseUrl: (id === "A" ? a : b).url.origin + "/" + id + "/api/rpc",
	}));
	await Bun.write(
		join(directory, "tauri-settings.json"),
		JSON.stringify({
			serverSettings: { schemaVersion: 1, servers, activeServerId: "A" },
		}),
	);
	return { hits, stop: () => Promise.all([a.stop(true), b.stop(true)]) };
}
