import type { Transaction } from "../interfaces/transaction-manager";
import type {
	MediaProcessingClaim,
	MediaProcessingState,
	MediaTask,
	MediaTaskKind,
} from "../processing/schemas";

export interface IMediaProcessingStateRepository {
	request(
		mediaId: string,
		task: MediaTask,
		tx?: Transaction,
		refresh?: boolean | "source-change",
	): Promise<MediaProcessingState>;
	backfill(
		items: { mediaId: string; task: MediaTask }[],
		tx: Transaction,
	): Promise<void>;
	hasDue(): Promise<boolean>;
	/** Claim one image's tasks together. On contention (null), the caller must roll back the transaction. */
	claimTicket(
		mediaId: string,
		tasks: MediaTask[],
		ticketId: string,
		token: string,
		tx: Transaction,
	): Promise<MediaProcessingClaim[] | null>;
	list(mediaId: string): Promise<MediaProcessingState[]>;
	claim(
		kinds: MediaTaskKind[],
		poolLimit?: number,
		mediaId?: string,
	): Promise<MediaProcessingClaim | null>;
	replaceClaim(claim: MediaProcessingClaim, task: MediaTask): Promise<boolean>;
	heartbeat(claim: MediaProcessingClaim): Promise<boolean>;
	complete(
		claim: MediaProcessingClaim,
		write: (tx: Transaction) => Promise<void>,
	): Promise<boolean>;
	fail(
		claim: MediaProcessingClaim,
		error: string,
		retryable: boolean,
	): Promise<boolean>;
	recoverExpired(limit: number): Promise<number>;
	retry(
		mediaId: string,
		kind: MediaTaskKind,
		revision: string,
	): Promise<boolean>;
}
