import { spawn } from "node:child_process";
import { join } from "node:path";
import { waitUntil } from "./wait";
import { findAvailablePort } from "../../../../scripts/e2e-port";
import { getE2eRuntimeDir } from "./fixture";
import { waitForSourceSync } from "./wait-for-source-sync";

export async function startWorker(port: string, directory?: string) {
	const child = spawn(
		"bun",
		["scripts/e2e-server.ts", ...(directory ? [directory] : [])],
		{
			env: { ...process.env, E2E_PORT: port },
			// The server wrapper saves build and runtime diagnostics to server.log.
			stdio: ["ignore", "ignore", "inherit"],
		},
	);
	let launchError: Error | undefined;
	child.once("error", (error) => {
		launchError = error;
	});
	const closed = new Promise<void>((resolve) => {
		child.once("exit", () => resolve());
		child.once("close", () => resolve());
	});
	const stop = async () => {
		if (child.exitCode !== null || child.signalCode !== null) return;
		child.kill();
		// The wrapper gives its runtime 8s. An inherited output pipe can
		// otherwise keep Node waiting for close after the wrapper has exited.
		const deadline = setTimeout(() => child.kill("SIGKILL"), 10_000);
		try {
			await closed;
		} finally {
			clearTimeout(deadline);
		}
	};
	const url = `http://127.0.0.1:${port}`;
	const logPath = join(getE2eRuntimeDir(), directory ?? "", "server.log");
	try {
		await waitUntil(
			async () => {
				if (launchError) throw launchError;
				if (child.exitCode !== null || child.signalCode !== null) {
					throw new Error(
						`E2E server exited (${child.exitCode ?? child.signalCode}). See ${logPath}`,
					);
				}
				const response = await fetch(
					process.env.E2E_MODE === "dev" ? url + "/__e2e_ready" : url,
					{
						signal: AbortSignal.timeout(10_000),
					},
				).catch(() => undefined);
				await response?.body?.cancel();
				return response?.ok;
			},
			directory ? 60_000 : 240_000,
			`Starting ${url}. See ${logPath}`,
		);
		await waitForSourceSync(url);
		return stop;
	} catch (error) {
		await stop();
		throw error;
	}
}

export default async function setup(config: {
	metadata: object;
	workers: number;
}) {
	const port = process.env.E2E_PORT;
	if (!port) throw new Error("Missing E2E_PORT");
	const primaryUrl = `http://127.0.0.1:${port}`;
	if (process.env.E2E_MODE !== "production" || config.workers === 1) {
		await waitForSourceSync(primaryUrl);
		return;
	}

	const ports = await Promise.all(
		Array.from({ length: config.workers }, async (_, index) =>
			index === 0 ? port : findAvailablePort(),
		),
	);
	const results = await Promise.allSettled([
		waitForSourceSync(primaryUrl),
		...ports.map(async (workerPort, index) =>
			workerPort === port
				? undefined
				: startWorker(workerPort, `worker-${index}`),
		),
	]);
	const stop = async () => {
		await Promise.all(
			results.map(async (result) =>
				result.status === "fulfilled" ? result.value?.() : undefined,
			),
		);
	};
	const failure = results.find((result) => result.status === "rejected");
	if (failure) {
		await stop();
		throw failure.reason;
	}
	process.env.E2E_WORKER_PORTS = ports.join(",");
	return stop;
}
