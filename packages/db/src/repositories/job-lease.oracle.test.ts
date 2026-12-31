import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, afterAll, expect, it } from "vitest";
import { activeRuns as jobs } from "../run-storage";
import { createTestDatabase } from "../tests/test-database";
import { createRunServices } from "./run-services";

let fixture: Awaited<ReturnType<typeof createTestDatabase>>;
const repo = createRunServices(() => fixture.database);
beforeAll(async () => {
	fixture = await createTestDatabase({ retireJobs: true });
});
afterAll(async () => {
	await fixture.client.close();
});
const law = "job-lease-db-clock-and-token";
const actions = fc.constantFrom(
	"renew",
	"forge",
	"expire",
	"recover",
	"claim",
	"finish",
	"fail",
	"old",
	"cancel",
	"age",
);
oracleProperty({
	id: law,
	law: {
		statement:
			"An expired claim cannot renew or finish. A new token fences the previous worker even if it supplies the current attempt number. Only lease expiry permits recovery.",
		authority: "Job claim and heartbeat (#619)",
		limits: "Single PGlite connection, forced database expiry, no waiting.",
	},
	owns: [
		"src/repositories/run-claims.ts#claimPending",
		"src/repositories/run-completion.ts#finishAttempt",
		"src/repositories/run-claims.ts#renewLease",
	],
	histories: {
		arbitrary: fc.array(actions, { minLength: 1, maxLength: 13 }),
		fixedSeeds: [619],
		runs: 30,
		fixed: [
			{
				name: "stale",
				history: [
					"age",
					"recover",
					"renew",
					"expire",
					"renew",
					"finish",
					"fail",
					"recover",
					"claim",
					"old",
					"forge",
					"finish",
				],
			},
			{
				name: "cancelled",
				history: ["cancel", "renew", "expire", "recover", "claim", "finish"],
			},
			{ name: "forged", history: ["forge", "finish"] },
		],
	},
	model: (history) => {
		let status = "in_progress",
			attempt = 1,
			expired = false,
			cancelled = false;
		return history.map((action) => {
			const active = status === "in_progress";
			let result: boolean | null = null;
			switch (action) {
				case "age":
					break;
				case "cancel":
					if (active) cancelled = true;
					else if (status === "pending") status = "cancelled";
					break;
				case "expire":
					if (active) expired = true;
					break;
				case "forge":
				case "old":
					result = false;
					break;
				case "renew":
					result = active && !expired && !cancelled;
					break;
				case "finish":
				case "fail":
					result = active && !expired;
					if (result)
						status = cancelled
							? "cancelled"
							: action === "fail"
								? "failed"
								: "completed";
					break;
				case "recover":
					result = active && expired;
					if (result) status = cancelled ? "cancelled" : "pending";
					break;
				case "claim":
					result = status === "pending";
					if (result) {
						attempt++;
						status = "in_progress";
						expired = false;
					}
					break;
			}
			return { result, status, attempt, leased: status === "in_progress" };
		});
	},
	driver: async (history, observe) => {
		const db = fixture.database;
		await db.delete(jobs);
		const { id } = await repo.create({ type: "processMedia" });
		let [current] = await repo.claimPending(1);
		const foreign = "11111111-1111-4111-8111-111111111111";
		let old = foreign;
		for (const [i, action] of history.entries()) {
			const attempt = current.attemptCount ?? 0;
			let result: boolean | null = null;
			switch (action) {
				case "age":
					await db.update(jobs).set({ updatedAt: new Date(0) });
					break;
				case "cancel":
					await repo.requestCancellation(id);
					break;
				case "expire":
					await db
						.update(jobs)
						.set({ leaseExpiresAt: new Date(0) })
						.where(eq(jobs.status, "in_progress"));
					break;
				case "forge":
				case "old":
				case "finish":
				case "fail":
					result =
						(await repo.finishAttempt(
							id,
							attempt,
							action === "fail"
								? { status: "failed", error: "fixture" }
								: { status: "completed", result: null },
							action === "forge"
								? foreign
								: action === "old"
									? old
									: current.claimToken,
						)) !== null;
					break;
				case "renew":
					result = await repo.renewLease(id, attempt, current.claimToken);
					break;
				case "recover":
					result = (await repo.requeueStaleInProgress()) === 1;
					break;
				case "claim": {
					const [next] = await repo.claimPending(1);
					result = !!next;
					if (next) {
						old = current.claimToken ?? foreign;
						current = next;
					}
					break;
				}
			}
			const [row] = await db.select().from(jobs);
			observe("lease " + i, {
				result,
				status: row.status,
				attempt: row.attemptCount,
				leased: !!row.claimToken && !!row.leaseExpiresAt,
			});
		}
	},
	check: (_history, trace, expected) => {
		for (const [i, value] of expected.entries()) {
			const violation = differs("lease " + i, law, trace[i]?.value, value);
			if (violation) return violation;
		}
		return pass;
	},
	calibrations: [
		{
			name: "accept forged completion",
			law,
			history: { fixed: "forged" },
			corrupt: (trace) =>
				trace.map((entry, i) =>
					i
						? entry
						: {
								...entry,
								value: {
									result: true,
									status: "completed",
									attempt: 1,
									leased: false,
								},
							},
				),
		},
	],
});

it("sets one-hour deadlines using the database clock and assigns independent tokens", async () => {
	const db = fixture.database;
	await db.delete(jobs);
	await repo.enqueueMany([{ type: "processMedia" }, { type: "processMedia" }]);

	const [a, b] = await repo.claimPending(2);
	expect(a.claimToken).toBeTruthy();
	expect(a.claimToken).not.toBe(b.claimToken);
	expect(await repo.renewLease(a.id, 1, b.claimToken)).toBe(false);
	await db
		.update(jobs)
		.set({ leaseExpiresAt: sql`clock_timestamp()+interval '2 minutes'` })
		.where(eq(jobs.id, a.id));

	expect(await repo.renewLease(a.id, 1, a.claimToken)).toBe(true);
	const rows = await db
		.select({
			valid: sql<boolean>`${jobs.leaseExpiresAt} between clock_timestamp()+interval '59 minutes' and clock_timestamp()+interval '61 minutes'`,
		})
		.from(jobs);
	expect(rows).toEqual([{ valid: true }, { valid: true }]);
	expect(await repo.requeueStaleInProgress()).toBe(0);
});

it("recovers only stale legacy rows and refuses tokenless writes", async () => {
	const db = fixture.database;
	await db.delete(jobs);
	const [stale, recent] = await db
		.insert(jobs)
		.values([
			{
				type: "processMedia",
				status: "in_progress",
				updatedAt: new Date(0),
				attemptCount: 1,
			},
			{
				type: "processMedia",
				status: "in_progress",
				updatedAt: sql`clock_timestamp() at time zone 'UTC'`,
				attemptCount: 1,
			},
		])
		.returning();
	expect(
		await repo.finishAttempt(
			stale.id,
			1,
			{ status: "completed", result: null },
			null,
		),
	).toBeNull();
	expect(await repo.requeueStaleInProgress()).toBe(1);
	expect((await repo.findById(recent.id))?.status).toBe("in_progress");
	const [claimed] = await repo.claimPending(1);
	expect(claimed.id).toBe(stale.id);
	expect(claimed.claimToken).toBeTruthy();
	await expect(
		repo.update(stale.id, { payload: { obsolete: true } }, 2, "invalid"),
	).rejects.toThrow("no longer available");
	await expect(repo.update(stale.id, { status: "completed" })).rejects.toThrow(
		"no longer available",
	);
	expect(await repo.renewLease(stale.id, 2, claimed.claimToken)).toBe(true);
});

it("does not let a different token mutate batch counts or register an artifact", async () => {
	const db = fixture.database;
	await db.delete(jobs);
	const parent = await repo.create({
		type: "batch_ccip_parent",
		status: "in_progress",
		payload: { total: 1, processed: 0, failed: 0 },
	});
	await repo.create({
		type: "extract_ccip_vector",
		parentId: (
			await repo.create({
				type: "import_batch_target",
				status: "in_progress",
				parentId: parent.id,
			})
		).id,
		payload: { mediaIds: [] },
	});
	const [child] = await repo.claimPending(1);
	const other = crypto.randomUUID();
	expect(
		await repo.finishAttempt(
			child.id,
			1,
			{ status: "completed", result: null },
			other,
		),
	).toBeNull();
	expect((await repo.findById(parent.id))?.payload).toEqual(parent.payload);
	await expect(
		repo.setArtifact(
			child.id,
			{
				path: "unused",
				fileName: "unused",
				contentType: "text/plain",
				size: 1,
				expiresAt: new Date(),
			},
			other,
		),
	).rejects.toThrow("lease lost");
	expect((await repo.findById(child.id))?.artifactPath).toBeNull();
});
