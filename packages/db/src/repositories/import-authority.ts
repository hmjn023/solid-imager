import "@solid-imager/core/ark-config";
import { type } from "arktype";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { downloadItemSchema } from "@solid-imager/core/media";
import { ResourceConflictError } from "@solid-imager/core/errors";
import { legacyJobs as jobs } from "../legacy-jobs";
import { importRequests as receipts, runAuthorities } from "../schema";
import type { DrizzleExecutor } from "../types";
import { canonicalJsonHash } from "./canonical-json";
import { auditImportRequests } from "./import-requests";

export const importInput = downloadItemSchema.required("targetUrl");
export function decodeImport(value: unknown) {
	if (typeof value !== "string") return value;
	try {
		const parsed: unknown = JSON.parse(value);
		return parsed;
	} catch {
		return value;
	}
}

export async function authority(
	tx: DrizzleExecutor,
	family: string,
	exclusive = false,
) {
	const [row] = await tx
		.select()
		.from(runAuthorities)
		.where(eq(runAuthorities.family, family))
		.for(exclusive ? "update" : "share");
	if (!row || row.authority === "moving")
		throw new ResourceConflictError("Run authority unavailable");
	return row;
}

export async function dedicatedImports(tx: DrizzleExecutor) {
	return (await authority(tx, "imports")).authority === "dedicated";
}

async function activate(tx: DrizzleExecutor, epoch: number) {
	const diff = await auditImportRequests(tx);
	if (diff.extra || diff.missing || diff.changed)
		throw new Error("Import shadow mismatch");
	const [related] = await tx
		.select({ id: jobs.id })
		.from(jobs)
		.where(
			sql`${jobs.type}='import_request' and (${jobs.parentId} is not null or exists(select 1 from jobs c where c.parent_id=${jobs.id}))`,
		)
		.limit(1);
	if (related) throw new Error("Import receipt has a parent or children");
	await tx.execute(sql`insert into legacy_run_archive(family,epoch,id,original)
 select 'imports',${epoch},j.id,to_jsonb(j) from jobs j where j.type='import_request'`);
	let cursor: string | undefined;
	for (;;) {
		const page = await tx
			.select()
			.from(receipts)
			.where(cursor ? gt(receipts.id, cursor) : undefined)
			.orderBy(asc(receipts.id))
			.limit(250);
		if (!page.length) break;
		for (const row of page) {
			cursor = row.id;
			const item = importInput(decodeImport(row.input));
			const block = async (reason: string) =>
				tx
					.update(receipts)
					.set({ status: "blocked", blockedReason: reason })
					.where(eq(receipts.id, row.id));
			if (row.status === "in_progress" || row.status === "failed") {
				await block("legacy_state");
				continue;
			}
			if (row.status !== "pending") continue;
			if (item instanceof type.errors) {
				await block("invalid_input");
				continue;
			}
			const [existing] = await tx
				.select({ id: jobs.id })
				.from(jobs)
				.where(
					and(
						eq(jobs.type, "downloadImage"),
						sql`${jobs.payload}->>'targetUrl'=${item.targetUrl} and ${jobs.createdAt}>=(select created_at from import_requests where id=${row.id})`,
					),
				)
				.limit(1);
			if (existing) {
				await block("possible_reservation");
				continue;
			}
			const key = canonicalJsonHash(item);
			const [first] = await tx
				.select({ id: receipts.id })
				.from(receipts)
				.where(
					and(eq(receipts.status, "pending"), eq(receipts.requestKey, key)),
				)
				.limit(1);
			await tx
				.update(receipts)
				.set(
					first
						? { canonicalId: first.id, status: "alias" }
						: { requestKey: key },
				)
				.where(eq(receipts.id, row.id));
		}
	}
	await tx.delete(jobs).where(eq(jobs.type, "import_request"));
}

async function rollback(tx: DrizzleExecutor, epoch: number) {
	// Restore original fields with database timestamp precision. Never reopen an alias
	// whose canonical receipt was already approved or cancelled.
	// Archived claims cannot resume after the authority switch.
	// A deleted destination survives in the submission result, but cannot be a jobs FK.
	await tx.execute(sql`insert into jobs
 select (jsonb_populate_record(null::jobs,
 coalesce(a.original,'{"type":"import_request","attempt_count":0,"retry_count":0}'::jsonb)
 || jsonb_build_object('id',r.id,'payload',r.input,'created_at',r.created_at,'updated_at',r.updated_at,
 'status',case when r.status='blocked' or (r.status='alias' and c.status='pending') then 'failed' else coalesce(c.status,r.status) end,
 'claim_token',null,'lease_expires_at',null,
 'source_id',destination.id,'result',coalesce(c.result,r.result),
 'finished_at',case when coalesce(c.status,r.status)='completed' then coalesce(c.updated_at,r.updated_at) end))).*
 from import_requests r left join import_requests c on c.id=r.canonical_id
 left join media_sources destination on destination.id=coalesce(c.target_source_id,r.target_source_id)
 left join legacy_run_archive a on a.id=r.id and a.family='imports' and a.epoch=${epoch}
 where coalesce(c.status,r.status)<>'cancelled'`);
	await tx.delete(receipts);
	await tx.execute(sql`insert into import_requests(id,target_source_id,status,input,result,created_at,updated_at)
 select id,source_id,status::text,payload,result,created_at,updated_at from jobs where type='import_request'`);
}

export async function switchImports(
	db: DrizzleExecutor,
	target: "dedicated" | "legacy",
	expectedEpoch: number,
) {
	return db.transaction(async (tx) => {
		// Lock runtime before imports, as switchRuntime does. Only touch jobs
		// for an actual transition, since retirement removes that name.
		const runtime = await authority(tx, "runtime");
		const state = await authority(tx, "imports", true);
		if (state.epoch !== expectedEpoch)
			throw new ResourceConflictError("Stale import epoch");
		if (state.authority === target) return state;
		if (runtime.authority !== "legacy")
			throw new Error("Roll back runtime first");
		await tx.execute(
			sql`lock table public.jobs,public.import_requests in share row exclusive mode nowait`,
		);
		const filter = eq(runAuthorities.family, "imports");
		await tx.update(runAuthorities).set({ authority: "moving" }).where(filter);
		if (target === "dedicated") await activate(tx, state.epoch + 1);
		else await rollback(tx, state.epoch);
		const [result] = await tx
			.update(runAuthorities)
			.set({
				authority: target,
				epoch: state.epoch + 1,
				changedAt: sql`clock_timestamp()`,
			})
			.where(filter)
			.returning();
		return result;
	});
}

export async function addImportReceipts(tx: DrizzleExecutor, items: unknown[]) {
	const byKey = new Map(
		items.map((raw) => {
			const input = importInput.assert(raw);
			return [canonicalJsonHash(input), input];
		}),
	);
	const added: { id: string; targetUrl: string }[] = [];
	for (const [requestKey, input] of [...byKey].sort(([a], [b]) =>
		a.localeCompare(b),
	)) {
		const [row] = await tx
			.insert(receipts)
			.values({ status: "pending", requestKey, input })
			.onConflictDoNothing()
			.returning({ id: receipts.id });
		if (row) added.push({ id: row.id, targetUrl: input.targetUrl });
	}
	return added;
}

export async function selectedReceipts(tx: DrizzleExecutor, ids: string[]) {
	const rows = await tx
		.select({ id: receipts.id, canonical: receipts.canonicalId })
		.from(receipts)
		.where(inArray(receipts.id, ids));
	return tx
		.select({ id: receipts.id, payload: receipts.input })
		.from(receipts)
		.where(
			and(
				inArray(
					receipts.id,
					rows.map((row) => row.canonical ?? row.id),
				),
				eq(receipts.status, "pending"),
			),
		)
		.orderBy(asc(receipts.id))
		.for("update");
}
