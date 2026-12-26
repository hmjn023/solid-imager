import "@solid-imager/core/ark-config";
import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import {
	endsPixivBrowserConnection,
	type PixivBrowserFailure,
	type PixivBrowserOperation,
	type PixivBrowserResult,
} from "@solid-imager/core/external-viewer";
import { type } from "arktype";

const POLL_MS = 5_000;
const BROWSER_IDLE_MS = 45_000;
const OPERATION_TIMEOUT_MS = 25_000;
const MAX_PENDING = 8;

export const pixivBrowserOffline = () =>
	new ORPCError("UNAUTHORIZED", {
		message:
			"Chrome の xtracter から pixiv の接続コードを発行し直してください。",
	});

function browserError(code: PixivBrowserFailure) {
	if (code === "UNAUTHORIZED") return pixivBrowserOffline();
	if (code === "BLOCKED" || code === "TOO_MANY_REQUESTS")
		return new ORPCError(code === "BLOCKED" ? "BAD_GATEWAY" : code, {
			message:
				"pixiv がアクセスを制限しました。Chrome の pixiv タブを確認してください。",
		});
	return new ORPCError(code, {
		message: "Chrome で pixiv の操作を完了できませんでした。",
	});
}

type Pending = {
	task: { id: string; request: PixivBrowserOperation };
	finish: (result: { data: unknown } | { error: unknown }) => void;
};

export class PixivBrowserConnection {
	private readonly queue = new Map<string, Pending>();
	private active: Pending | undefined;
	private wake: (() => void) | undefined;
	private lastPollAt: number;
	private polling = false;
	private connected = false;
	private closed = false;

	constructor(
		private expiresAt: number,
		private readonly now: () => number,
	) {
		this.lastPollAt = now();
	}

	available() {
		const now = this.now();
		if (now >= this.expiresAt || now - this.lastPollAt >= BROWSER_IDLE_MS)
			this.close();
		return !this.closed;
	}

	connect(expiresAt: number) {
		this.expiresAt = expiresAt;
		this.connected = true;
		this.wake?.();
	}

	close() {
		if (this.closed) return;
		this.closed = true;
		const error = pixivBrowserOffline();
		this.active?.finish({ error });
		this.active = undefined;
		for (const pending of this.queue.values()) pending.finish({ error });
		this.wake?.();
	}

	async call<T>(
		request: PixivBrowserOperation,
		output: (data: unknown) => T | InstanceType<typeof type.errors>,
		signal?: AbortSignal,
	): Promise<T> {
		if (!this.available() || !this.connected) throw pixivBrowserOffline();
		signal?.throwIfAborted();
		if (this.queue.size + Number(!!this.active) >= MAX_PENDING)
			throw new ORPCError("TOO_MANY_REQUESTS", {
				message: "Chrome で pixiv の操作が集中しています。",
			});
		const id = randomUUID();
		const data = await new Promise<unknown>((resolve, reject) => {
			const finish: Pending["finish"] = (result) => {
				this.queue.delete(id);
				clearTimeout(timeout);
				signal?.removeEventListener("abort", abort);
				if ("error" in result) reject(result.error);
				else resolve(result.data);
			};
			const abort = () => finish({ error: signal?.reason });
			const timeout = setTimeout(
				() =>
					finish({
						error: new ORPCError("GATEWAY_TIMEOUT", {
							message:
								"Chrome から pixiv の操作結果が時間内に戻りませんでした。",
						}),
					}),
				OPERATION_TIMEOUT_MS,
			);
			signal?.addEventListener("abort", abort, { once: true });
			this.queue.set(id, { task: { id, request }, finish });
			this.wake?.();
		});
		const result = output(data);
		if (result instanceof type.errors)
			throw new ORPCError("BAD_GATEWAY", {
				message: "Chrome から受け取った pixiv の応答を読めませんでした。",
			});
		return result;
	}

	async poll(reply?: PixivBrowserResult, signal?: AbortSignal) {
		if (!this.available()) return { state: "closed" as const, task: null };
		if (this.polling || this.active?.task.id !== reply?.id)
			throw new ORPCError("CONFLICT", {
				message: "pixiv の操作結果が待機中の操作と一致しません。",
			});
		this.polling = true;
		this.lastPollAt = this.now();
		try {
			if (this.active && reply) {
				const { result } = reply;
				const pending = this.active;
				this.active = undefined;
				if (result.ok) pending.finish({ data: result.data });
				else {
					pending.finish({ error: browserError(result.code) });
					if (endsPixivBrowserConnection(result.code)) this.close();
				}
			}
			if (!this.closed && !this.queue.size && !signal?.aborted)
				await this.waitForTask(signal);
			signal?.throwIfAborted();
			if (!this.available()) return { state: "closed" as const, task: null };
			const pending = this.queue.values().next().value;
			if (pending) {
				this.active = pending;
				this.queue.delete(pending.task.id);
			}
			return {
				state: this.connected ? ("connected" as const) : ("waiting" as const),
				task: pending?.task ?? null,
			};
		} finally {
			this.polling = false;
		}
	}

	private waitForTask(signal?: AbortSignal) {
		return new Promise<void>((resolve) => {
			const finish = () => {
				clearTimeout(timeout);
				signal?.removeEventListener("abort", finish);
				this.wake = undefined;
				resolve();
			};
			const timeout = setTimeout(finish, POLL_MS);
			this.wake = finish;
			signal?.addEventListener("abort", finish, { once: true });
		});
	}
}
