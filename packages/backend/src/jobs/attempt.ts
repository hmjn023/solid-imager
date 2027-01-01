import { logger } from "../logger";
import { transient } from "./job-retry";

export const HEARTBEAT_MS = 5 * 60 * 1000;

// Do not overlap renewals. Shutdown must wait for the last renewal before
// closing the database or releasing attempt-local resources.
export function startHeartbeat(
	renew: () => Promise<unknown>,
	interval = HEARTBEAT_MS,
) {
	let pending: Promise<void> | undefined;
	const timer = setInterval(() => {
		if (pending) return;
		pending = renew()
			.then(
				() => {},
				(err) => logger.error({ err }, "Job heartbeat failed"),
			)
			.finally(() => {
				pending = undefined;
			});
	}, interval);
	return async () => {
		clearInterval(timer);
		await pending;
	};
}

export async function executeAttempt(options: {
	heartbeat: () => Promise<unknown>;
	execute: () => Promise<void>;
	interval?: number;
	fail?: (
		message: string,
		retryable: boolean,
		error: unknown,
	) => Promise<unknown>;
	cleanup?: () => Promise<void> | undefined;
}) {
	const stop = startHeartbeat(options.heartbeat, options.interval);
	try {
		await options.execute();
	} catch (error) {
		// Durable jobs already settle individual processor failures. Never retry an ambiguous group commit.
		if (!options.fail) throw error;
		logger.warn({ err: error }, "Processing attempt failed");
		await options.fail(
			error instanceof Error ? error.message : String(error),
			transient(error),
			error,
		);
	} finally {
		await stop();
		await options.cleanup?.();
	}
}
