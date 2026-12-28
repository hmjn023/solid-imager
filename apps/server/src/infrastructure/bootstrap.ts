import { createBackendRuntime } from "@solid-imager/backend";
import { logger } from "@solid-imager/backend/logger";

// Reuse the server owner across hot reloads and lazy API imports.
const host = globalThis as typeof globalThis & {
	solidImagerServer?: ReturnType<typeof createServer>;
};

function createServer() {
	const runtime = createBackendRuntime();
	let stopping = false;
	const cleanup = () => {
		if (stopping) return;
		stopping = true;
		void runtime.close().then(
			() => process.exit(0),
			(err: unknown) => {
				logger.error({ err }, "Failed to close the server backend");
				process.exit(1);
			},
		);
	};
	let installed = false;
	function installCleanup() {
		if (installed) return;
		process.on("SIGINT", cleanup);
		process.on("SIGTERM", cleanup);
		installed = true;
	}
	return {
		closeServer: runtime.close,
		initServices: runtime.initialize,
		prepareServer: () => runtime.start(false),
		startBackgroundWorker: () => {
			runtime.startWorker();
			installCleanup();
		},
		startServer: async () => {
			await runtime.start();
			installCleanup();
		},
	};
}

export const {
	closeServer,
	initServices,
	prepareServer,
	startBackgroundWorker,
	startServer,
} = (host.solidImagerServer ??= createServer());
