import {
	AUTO_RETRY_TYPES,
	CONFIG_RETRY_TICKET_TYPES,
	MAX_JOB_RETRIES,
	type Job,
} from "@solid-imager/core/jobs";
import { isRecord } from "@solid-imager/core/utils";

// Only retry classified transport errors and rolled-back transactions.
// Do not infer retryability from user-controlled exception text.
export class MediaConfigurationChangedError extends Error {}
export class DictionarySnapshotChangedError extends Error {}
const TRANSIENT_CODES = new Set([
	"ECONNRESET",
	"ECONNREFUSED",
	"EPIPE",
	"ETIMEDOUT",
	"EAI_AGAIN",
	"ENETUNREACH",
	"EHOSTUNREACH",
	"UND_ERR_CONNECT_TIMEOUT",
	"UND_ERR_HEADERS_TIMEOUT",
	"UND_ERR_SOCKET",
	"40001",
	"40P01",
	"55P03",
]);
const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export function transient(error: unknown, depth = 0): boolean {
	if (depth >= 6 || !isRecord(error)) return false;
	if (error instanceof AggregateError)
		return (
			error.errors.length > 0 &&
			error.errors.every((item: unknown) => transient(item, depth + 1))
		);
	if (
		error.name === "AbortError" ||
		error.name === "SchemaValidationError" ||
		error.name === "TraversalError"
	)
		return false;
	if (
		error instanceof DictionarySnapshotChangedError ||
		error instanceof MediaConfigurationChangedError ||
		error.code === "TIMEOUT"
	)
		return true;
	const status = error.status ?? error.statusCode;
	if (typeof status === "number") return TRANSIENT_STATUSES.has(status);
	if (error.name === "TimeoutError") return true;
	if (typeof error.code === "string" && TRANSIENT_CODES.has(error.code))
		return true;
	if (typeof error.errno === "string" && TRANSIENT_CODES.has(error.errno))
		return true;
	return transient(error.cause, depth + 1);
}

export function shouldRetryJob(
	job: Pick<Job, "type" | "retryCount">,
	error: unknown,
) {
	return (
		(job.retryCount ?? 0) < MAX_JOB_RETRIES &&
		((AUTO_RETRY_TYPES.some((type) => type === job.type) && transient(error)) ||
			(error instanceof MediaConfigurationChangedError &&
				CONFIG_RETRY_TICKET_TYPES.some((type) => type === job.type)))
	);
}
