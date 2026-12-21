import type { MediaProcessingClaim } from "../processing/schemas";
import type { Transaction } from "../interfaces/transaction-manager";
import type {
	JobStatus,
	JobAttemptOutcome,
	JobTerminalStatus,
} from "./schemas";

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
		/** Used only after the entire set of input revisions and tickets has been locked. */
		ai?: {
			claim: MediaProcessingClaim;
			write: NonNullable<JobOutput["write"]>;
			verify: () => void;
		};
		cleanup: () => Promise<void>;
		heartbeat: () => Promise<void>;
		settle: (
			tx: Transaction,
			status: JobStatus,
			error?: string,
		) => Promise<void>;
	};
	write?: (tx: Transaction, queue: PublicationQueue) => Promise<void>;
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

export type RunAdmission = {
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
	create(job: NewJob, tx?: Transaction): Promise<Job>;
	/** Queue standalone work and return the number inserted, without loading payloads back. */
	enqueueMany(
		jobs: NewJob[],
		options?: { ignoreConflicts?: boolean },
	): Promise<number>;
	createIfUnique(
		job: NewJob,
		owner?: import("./import-batch").ImportWorkOwner,
		tx?: Transaction,
	): Promise<Job | null>;
};

export type BatchRuns = {
	/** Creates the non-executable parent and its dispatch request in one transaction. */
	createBatch(parent: NewJob, dispatch: Omit<NewJob, "parentId">): Promise<Job>;
	/** Finalizes an open aggregate only after its known item count is accounted for. */
	finishBatch(id: string): Promise<JobTerminalStatus | null>;
	/** Reopens failed work and its existing targets in one transaction. */
	retryFailedBatch(
		id: string,
		replacementUploadId?: string,
	): Promise<Job | null>;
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
};

export type RunControl = {
	findById(id: string): Promise<Job | null>;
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
};

export type RunClaims = {
	/** Candidate types before dependency checks. Null means the scan was capped, so try all pools. */
	peekPendingTypes(): Promise<string[] | null>;
	findPending(
		limit: number,
		options?: {
			excludeTypes?: string[];
			includeTypes?: string[];
		},
	): Promise<Job[]>;
	claimPending(
		limit: number,
		options?: {
			excludeTypes?: string[];
			includeTypes?: string[];
			poolLimit?: number;
			createdBefore?: Date;
			preferStandalone?: boolean;
			standaloneOnly?: boolean;
			/** Limit counts execution slots. Rows sharing a token run serially in one slot. */
			groupAi?: boolean;
			/** Total image budget across all grouped AI slots for this claim. */
			maxAiClaimItems?: number;
		},
	): Promise<Job[]>;
	renewLease(
		id: string,
		attempt: number,
		claimToken: Job["claimToken"],
	): Promise<boolean>;
	requeueStaleInProgress(): Promise<number>;
};

export type PreparedAiJob = {
	job: Job;
	output: JobOutput;
	result: Extract<JobAttemptOutcome, { status: "completed" }>["result"];
};

export type RunCompletion = {
	/** False only when no writes committed and individual settlement is required. */
	finishAiBatch?(items: readonly PreparedAiJob[]): Promise<boolean>;
	/** Resolves cancellation and the outcome atomically. Pending means a scheduled retry, null means lost ownership. */
	finishAttempt(
		id: string,
		attemptCount: number,
		outcome: JobAttemptOutcome,
		claimToken: Job["claimToken"],
		output?: JobOutput,
	): Promise<JobTerminalStatus | "pending" | null>;
};

export type PublicationQueue = Pick<RunAdmission, "create" | "createIfUnique"> &
	Pick<BatchRuns, "setBatchTotal"> &
	Pick<RunControl, "setArtifact"> & {
		/** Register a write on the enclosing transaction, after validation and before final lease checks. */
		beforeSettlement?: (write: (tx: Transaction) => Promise<void>) => void;
	};
export type MediaRuns = RunAdmission & Pick<RunControl, "findById" | "update">;
export type RunWorker = RunClaims &
	RunCompletion &
	Pick<RunControl, "findById" | "isCancellationRequested">;
/** Handlers can submit work and inspect progress but cannot claim or settle attempts. */
export type RunOperations = RunAdmission & RunControl & BatchRuns;
export type RunServices = RunOperations & RunClaims & RunCompletion;
