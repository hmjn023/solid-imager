import type { Job } from "@solid-imager/core/jobs";
import { isJobStatus } from "@solid-imager/core/utils";
import { sql } from "drizzle-orm";
import { activeRuns as jobs } from "../run-storage";

// Only child jobs can carry an import context. Avoid transferring the input
// and result of every standalone job back from the database on transitions.
export const PARENT_CONTEXT = {
	parentId: jobs.parentId,
	payload:
		sql`CASE WHEN ${jobs.parentId} IS NOT NULL THEN ${jobs.payload} END`.mapWith(
			jobs.payload,
		),
};

type RawClaimedJob = {
	id: unknown;
	type: unknown;
	mediaSourceId: unknown;
	status: unknown;
	payload: unknown;
	result: unknown;
	error: unknown;
	createdAt: unknown;
	updatedAt: unknown;
	parentId: unknown;
	cancelRequestedAt: unknown;
	cancelledAt: unknown;
	attemptCount: unknown;
	claimToken: unknown;
	leaseExpiresAt: unknown;
	availableAt: unknown;
	retryCount: unknown;
	startedAt: unknown;
	finishedAt: unknown;
	artifactPath: unknown;
	artifactFileName: unknown;
	artifactContentType: unknown;
	artifactSize: unknown;
	artifactExpiresAt: unknown;
};

export function mapJob(row: typeof jobs.$inferSelect): Job {
	return {
		id: row.id,
		type: row.type,
		mediaSourceId: row.mediaSourceId,
		status: isJobStatus(row.status) ? row.status : "pending",
		payload: row.payload,
		result: row.result,
		error: row.error,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		parentId: row.parentId,
		cancelRequestedAt: row.cancelRequestedAt,
		cancelledAt: row.cancelledAt,
		attemptCount: row.attemptCount,
		claimToken: row.claimToken,
		leaseExpiresAt: row.leaseExpiresAt,
		availableAt: row.availableAt,
		retryCount: row.retryCount,
		startedAt: row.startedAt,
		finishedAt: row.finishedAt,
		artifactPath: row.artifactPath,
		artifactFileName: row.artifactFileName,
		artifactContentType: row.artifactContentType,
		artifactSize: row.artifactSize,
		artifactExpiresAt: row.artifactExpiresAt,
	};
}

export function extractRows(result: unknown): unknown[] {
	if (Array.isArray(result)) {
		return result;
	}

	if (result && typeof result === "object" && "rows" in result) {
		const rows = (result as { rows: unknown }).rows;
		return Array.isArray(rows) ? rows : [];
	}

	return [];
}

export function mapClaimedJob(row: unknown): Job {
	if (!row || typeof row !== "object") {
		throw new Error("Invalid claimed job row");
	}

	const raw = row as RawClaimedJob;
	return {
		id: requireString(raw.id, "id"),
		type: requireString(raw.type, "type"),
		mediaSourceId: nullableString(raw.mediaSourceId, "mediaSourceId"),
		status: requireJobStatus(raw.status),
		payload: parseJsonColumn(raw.payload, "payload"),
		result: parseJsonColumn(raw.result, "result"),
		error: nullableString(raw.error, "error"),
		createdAt: requireDate(raw.createdAt, "createdAt"),
		updatedAt: requireDate(raw.updatedAt, "updatedAt"),
		parentId: nullableString(raw.parentId, "parentId"),
		cancelRequestedAt: nullableDate(raw.cancelRequestedAt, "cancelRequestedAt"),
		cancelledAt: nullableDate(raw.cancelledAt, "cancelledAt"),
		claimToken: requireString(raw.claimToken, "claimToken"),
		leaseExpiresAt: requireDate(raw.leaseExpiresAt, "leaseExpiresAt"),
		availableAt: nullableDate(raw.availableAt, "availableAt"),
		retryCount: requireNumber(raw.retryCount, "retryCount"),
		attemptCount: nullableNumber(raw.attemptCount, "attemptCount") ?? 0,
		startedAt: nullableDate(raw.startedAt, "startedAt"),
		finishedAt: nullableDate(raw.finishedAt, "finishedAt"),
		artifactPath: nullableString(raw.artifactPath, "artifactPath"),
		artifactFileName: nullableString(raw.artifactFileName, "artifactFileName"),
		artifactContentType: nullableString(
			raw.artifactContentType,
			"artifactContentType",
		),
		artifactSize: nullableNumber(raw.artifactSize, "artifactSize"),
		artifactExpiresAt: nullableDate(raw.artifactExpiresAt, "artifactExpiresAt"),
	};
}

function requireString(value: unknown, fieldName: string): string {
	if (typeof value !== "string") {
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
	return value;
}

function nullableString(value: unknown, fieldName: string): string | null {
	if (value === null) {
		return null;
	}
	if (typeof value !== "string") {
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
	return value;
}

function requireJobStatus(value: unknown): Job["status"] {
	if (
		value === "pending" ||
		value === "in_progress" ||
		value === "completed" ||
		value === "failed" ||
		value === "cancelled"
	) {
		return value;
	}
	throw new Error("Invalid claimed job row: status");
}

function requireDate(value: unknown, fieldName: string): Date {
	if (value instanceof Date) {
		return value;
	}
	if (typeof value === "string") {
		const date = new Date(value);
		if (!Number.isNaN(date.getTime())) {
			return date;
		}
	}
	throw new Error(`Invalid claimed job row: ${fieldName}`);
}

function nullableDate(value: unknown, fieldName: string): Date | null {
	if (value === null || value === undefined) {
		return null;
	}
	return requireDate(value, fieldName);
}

function requireNumber(value: unknown, fieldName: string): number {
	const numberValue =
		typeof value === "number"
			? value
			: typeof value === "string" && value.trim() !== ""
				? Number(value)
				: null;
	if (numberValue === null || !Number.isFinite(numberValue)) {
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
	return numberValue;
}

function nullableNumber(value: unknown, fieldName: string): number | null {
	if (value === null || value === undefined) {
		return null;
	}
	return requireNumber(value, fieldName);
}

export function parseJsonColumn(value: unknown, fieldName: string): unknown {
	if (typeof value !== "string") {
		return value;
	}
	try {
		return JSON.parse(value);
	} catch {
		// A JSONB string is valid storage even when it is not a serialized
		// object. Let dispatch fail that row without abandoning its claimed peers.
		if (fieldName === "payload") return value;
		throw new Error(`Invalid claimed job row: ${fieldName}`);
	}
}
