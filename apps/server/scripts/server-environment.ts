import path from "node:path";
export function serverEnvironment(
	appRoot: string,
	buildRoot: string,
	mode: string,
	port: string,
	runtimeDir: string,
	routeTreePath: string,
): Record<string, string> {
	const inherited = Object.fromEntries(
		Object.entries(process.env).flatMap(([key, value]) => {
			if (value === undefined || key.startsWith("CONFIG_")) {
				return [];
			}
			return [[key, value]];
		}),
	);
	const runtimeNodePath = [
		path.join(appRoot, "node_modules"),
		// The isolated output lives under /tmp, outside the workspace dependency
		// tree. Include hoisted packages so Bun cannot fall back to auto-install.
		path.join(appRoot, "../..", "node_modules"),
		inherited.NODE_PATH,
	]
		.filter((value): value is string => Boolean(value))
		.join(path.delimiter);

	return {
		...inherited,
		E2E: "1",
		E2E_MODE: mode,
		E2E_PORT: port,
		E2E_RUNTIME_DIR: runtimeDir,
		E2E_ROUTE_TREE_PATH: routeTreePath,
		E2E_OUTPUT_DIR: path.join(buildRoot, "output"),
		API_PUBLIC_ORIGIN: "https://imager.example.test",
		DB_HOST: "pglite",
		PGLITE_DATA_DIR: path.join(runtimeDir, "pglite"),
		CONFIG_PATH: path.join(runtimeDir, "config.json"),
		CHARACTER_CLUSTERING_DIR: path.join(runtimeDir, "character-clustering"),
		NITRO_HOST: "127.0.0.1",
		NITRO_PORT: port,
		PORT: port,
		NODE_PATH: runtimeNodePath,
	};
}
