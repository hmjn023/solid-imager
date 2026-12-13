import type { Transaction } from "../interfaces/transaction-manager";
import type {
	JobStatus,
	JobAttemptOutcome,
	JobTerminalStatus,
} from "../jobs/schemas";

/** Persisted job state, including cancellation, retry and optional artifact metadata. */
export type Job = {
	id: string;
	type: string;
	mediaSourceId: string | null;
	status: JobStatus;
	payload: unknown;
	result: unknown;
	error: string | null;
	createdAt: Date;
	updatedAt: Date;
	parentId: string | null;
	cancelRequestedAt?: Date | null;
	cancelledAt?: Date | null;
	attemptCount?: number;
	claimToken?: string | null;
	leaseExpiresAt?: Date | null;
	availableAt?: Date | null;
	retryCount?: number;
	startedAt?: Date | null;
	finishedAt?: Date | null;
	artifactPath?: string | null;
	artifactFileName?: string | null;
	artifactContentType?: string | null;
	artifactSize?: number | null;
	artifactExpiresAt?: Date | null;
};

/** In-memory work prepared by a processor, never serialized into a job. */
export type JobOutput = {
	media?: {
		cleanup: () => Promise<void>;
		heartbeat: () => Promise<void>;
		settle: (
			tx: Transaction,
			status: JobStatus,
			error?: string,
		) => Promise<void>;
	};
	write?: (
		tx: Transaction,
		queue: Pick<
			IJobRepository,
			"createIfUnique" | "create" | "setBatchTotal" | "setArtifact"
		>,
	) => Promise<void>;
	progress?: { processed: number; failed: number };
	afterCommit?: () => void;
};

/** Identity of a claimed vector job at its storage boundary. */
export type VectorJobAttempt = {
	/** Exact modified_at values captured before inference for work without a single admission revision. */
	mediaStamps?: ReadonlyMap<string, string>;
	output?: JobOutput;
	id: string;
	attemptCount: number;
	claimToken?: string | null;
	mediaSourceId: string;
};

/** Job creation fields; the repository supplies omitted defaults. */
export type NewJob = {
	id?: string;
	type: string;
	mediaSourceId?: string | null;
	status?: JobStatus;
	payload?: unknown;
	result?: unknown;
	error?: string | null;
	createdAt?: Date;
	updatedAt?: Date;
	parentId?: string | null;
	cancelRequestedAt?: Date | null;
	cancelledAt?: Date | null;
	attemptCount?: number;
	startedAt?: Date | null;
	finishedAt?: Date | null;
	artifactPath?: string | null;
	artifactFileName?: string | null;
	artifactContentType?: string | null;
	artifactSize?: number | null;
	artifactExpiresAt?: Date | null;
};

/** Progress counters for a parent batch job. */
export type BatchProgress = {
	processed: number;
	failed: number;
	total: number;
};

/** Port for job persistence, claiming, cancellation and batch progress updates. */
export type IJobRepository = {
	/** Server admission for standalone media. Parent-owned work retains its cancellation and progress contract. */
	requestMediaProcessing?: (
		sourceId: string,
		mediaId: string,
		options?: {
			skipMetadataExtraction?: boolean;
			skipThumbnailGeneration?: boolean;
			thumbnailOnly?: boolean;
			repairOnly?: boolean;
			refresh?: boolean;
		},
		tx?: Transaction,
	) => Promise<void>;
	create(job: NewJob): Promise<Job>;
	/** Queue standalone work and return the number inserted, without loading payloads back. */
	enqueueMany(
		jobs: NewJob[],
		options?: { ignoreConflicts?: boolean },
	): Promise<number>;
	/** Creates the non-executable parent and its dispatch request in one transaction. */
	createBatch(parent: NewJob, dispatch: Omit<NewJob, "parentId">): Promise<Job>;
	/** Resolves cancellation and the outcome atomically. Pending means a scheduled retry, null means lost ownership. */
	finishAttempt(
		id: string,
		attemptCount: number,
		outcome: JobAttemptOutcome,
		claimToken: Job["claimToken"],
		output?: JobOutput,
	): Promise<JobTerminalStatus | "pending" | null>;
	/** Finalizes an open aggregate only after its known item count is accounted for. */
	finishBatch(id: string): Promise<JobTerminalStatus | null>;
	createIfUnique(
		job: NewJob,
		owner?: import("../jobs/import-batch").ImportWorkOwner,
	): Promise<Job | null>;
	findById(id: string): Promise<Job | null>;
	/** Candidate types before dependency checks. Null means the scan was capped, so try all pools. */
	peekPendingTypes(): Promise<string[] | null>;
	findPending(
		limit: number,
		options?: {
			excludeTypes?: string[];
			includeTypes?: string[];
		},
	): Promise<Job[]>;
	/** Reopens failed work and its existing targets in one transaction. */
	retryFailedBatch(
		id: string,
		replacementUploadId?: string,
	): Promise<Job | null>;
	requestCancellation(id: string): Promise<void>;
	isCancellationRequested(id: string): Promise<boolean>;
	setArtifact(
		id: string,
		artifact: {
			path: string;
			fileName: string;
			contentType: string;
			size: number;
			expiresAt: Date;
		},
		claimToken: Job["claimToken"],
	): Promise<void>;
	update(
		id: string,
		data: Partial<Job>,
		attempt?: number,
		claimToken?: string | null,
	): Promise<void>;
	setBatchTotal(parentId: string, total: number): Promise<BatchProgress>;
	recordBatchChildOutcome(
		parentId: string,
		childId: string,
		attempt: number,
		processed: number,
		failed: number,
		claimToken: Job["claimToken"],
	): Promise<BatchProgress | null>;
	incrementProgress(
		id: string,
		progressKey?: string,
		amount?: number,
	): Promise<BatchProgress | null>;
	incrementFailedCount(
		id: string,
		progressKey?: string,
		amount?: number,
	): Promise<BatchProgress | null>;
	claimPending(
		limit: number,
		options?: {
			excludeTypes?: string[];
			includeTypes?: string[];
			poolLimit?: number;
			createdBefore?: Date;
			preferStandalone?: boolean;
			standaloneOnly?: boolean;
		},
	): Promise<Job[]>;
	renewLease(
		id: string,
		attempt: number,
		claimToken: Job["claimToken"],
	): Promise<boolean>;
	requeueStaleInProgress(): Promise<number>;
};
