export const mediaPilots = ["search", "tags"].map((name) => {
	const port = process.env[`PILOT_${name.toUpperCase()}_PORT`];
	if (!port || !/^\d+$/.test(port))
		throw new Error("Use bun run test:e2e:media");
	return { name, url: `http://127.0.0.1:${port}` };
});
export const viewport = { width: 1440, height: 900 };

export const output =
	process.env.PILOT_OUTPUT ?? "test-results/media-pilot/local";
