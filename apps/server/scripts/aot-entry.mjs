// Nitro starts listening on import. A worker must never initialize the HTTP server.
if (process.argv[2] === "--inference-worker") {
	await import("../.output/server/inference-worker.cjs");
} else {
	await import("../.output/server/index.mjs");
}
