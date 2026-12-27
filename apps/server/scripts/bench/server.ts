import { AppConfigSchema } from "@solid-imager/core/config";
import { join, resolve } from "node:path";
import { createClient } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { ensureProductionBuild } from "../e2e-build-cache";
import { serverEnvironment } from "../server-environment";
import { prepareRuntimeDirectory } from "../isolated-runtime";
import type { DrizzleExecutor } from "@solid-imager/db";
import { seedDatabase, withDatabase, type Dataset } from "./data";

function connect(url: string) {
	return createClient(appContract, { url });
}
export type Client = ReturnType<typeof connect>;

export interface BenchmarkPostgres {
	db: DrizzleExecutor;
	port: string;
	password: string;
}

export async function serve(
	dir: string,
	data: Dataset,
	profile: string,
	runtime: "bun" | "aot" | undefined,
	signal: AbortSignal,
	run: (client: Client, url: string, pid: number) => Promise<void>,
	postgres?: BenchmarkPostgres,
) {
	const root = resolve(import.meta.dir, "../..");
	const { routeTreePath } = await prepareRuntimeDirectory(dir);
	const port = freePort();
	const env = serverEnvironment(
		root,
		dir,
		"production",
		port,
		dir,
		routeTreePath,
	);
	env.E2E_HMR_PORT = port;

	const outputDir = runtime ? join(root, ".output") : env.E2E_OUTPUT_DIR;
	const spawn = (args: string[]) =>
		Bun.spawn([process.execPath, ...args], {
			cwd: root,
			env,
			stdout: "inherit",
			stderr: "inherit",
			signal,
		});
	if (!runtime)
		await ensureProductionBuild({
			appRoot: root,
			outputDir,
			environment: env,
			build: async () => {
				if (await spawn(["run", "build"]).exited) throw Error("Build failed");
			},
		});
	if (postgres) {
		await seedDatabase(postgres.db, dir, data, "web");
		Object.assign(env, {
			NODE_ENV: "production",
			VITEST: "false",
			DB_HOST: "127.0.0.1",
			PGPORT: postgres.port,
			POSTGRES_DB: "postgres",
			POSTGRES_USER: "postgres",
			POSTGRES_PASSWORD: postgres.password,
			DB_POSTGRES_DRIVER: "bun-sql",
		});
	} else await withDatabase(dir, data, "web");
	if (profile === "embedding" || profile === "tagging") {
		env.E2E_FRESH = "1";
		env.HF_HUB_OFFLINE = "1";
		const configFile = Bun.file(env.CONFIG_PATH);
		const config = AppConfigSchema.assert(await configFile.json());
		config.ai.provider = "cpu";
		await Bun.write(configFile, JSON.stringify(config));
	}
	signal.throwIfAborted();
	const server = Bun.spawn(
		runtime === "aot"
			? [join(outputDir, "server/imager-aot")]
			: [
					process.execPath,
					...(runtime
						? []
						: ["--preload=" + join(root, "scripts/e2e-bun-preload.ts")]),
					join(outputDir, "server/index.mjs"),
				],
		{ cwd: root, env, signal, stdout: "ignore", stderr: "inherit" },
	);
	const url = "http://127.0.0.1:" + port;
	try {
		const deadline = Date.now() + 120000;
		while (true) {
			signal.throwIfAborted();
			if (server.exitCode !== null || Date.now() > deadline)
				throw Error("Server did not start");
			const response = await fetch(url, {
				signal: AbortSignal.timeout(3000),
			}).catch(() => null);
			await response?.body?.cancel();
			if (response?.ok) break;
			await Bun.sleep(200);
		}
		const client = connect(url);
		while (true) {
			signal.throwIfAborted();
			const sources = await client.sources.list();
			if (
				sources.length !== data.sourceIds.length ||
				sources.some(
					(source) =>
						!source.id ||
						!data.sourceIds.includes(source.id) ||
						source.syncStatus === "error",
				)
			)
				throw Error("Unexpected source or sync failure");
			if (
				sources.every(
					(source) =>
						source.lastSyncCompletedAt && source.syncStatus === "idle",
				)
			)
				break;
			if (Date.now() > deadline) throw Error("Initial sync timed out");
			await Bun.sleep(100);
		}
		const ready = await client.media.search({ params: { limit: 1 } });
		if (
			ready.total !== data.rows.length ||
			ready.media[0]?.id !== data.rows[0].id
		)
			throw Error("Wrong isolated dataset");
		if (profile !== "desktop-spa") return await run(client, url, server.pid);
		const spaPort = freePort();
		env.E2E_DESKTOP_SPA_PORT = spaPort;
		env.E2E_DESKTOP_SPA_HMR_PORT = spaPort;
		const config = ["--config", "src/tests/e2e/desktop-app/vite.config.ts"];
		if (await spawn(["x", "vite", "build", ...config]).exited)
			throw Error("SPA build failed");
		const preview = spawn(["x", "vite", "preview", ...config]);
		try {
			const origin = "http://127.0.0.1:" + spaPort;
			const until = Date.now() + 30000;
			while (Date.now() < until && preview.exitCode === null) {
				const res = await fetch(origin, {
					signal: AbortSignal.timeout(2000),
				}).catch(() => null);
				await res?.body?.cancel();
				if (res?.ok) return await run(client, origin, server.pid);
				await Bun.sleep(100);
			}
			throw Error("SPA preview did not start");
		} finally {
			preview.kill();
			await preview.exited;
		}
	} finally {
		server.kill();
		const timeout = setTimeout(() => server.kill("SIGKILL"), 8000);
		await server.exited;
		clearTimeout(timeout);
	}
}

export function freePort() {
	const socket = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: { data() {} },
	});
	const port = String(socket.port);
	socket.stop(true);
	return port;
}
