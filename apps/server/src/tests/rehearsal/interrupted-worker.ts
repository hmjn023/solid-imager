import { sql } from "drizzle-orm";
import assert from "node:assert/strict";
import { SQL } from "bun";
import {
	requireJobTransaction,
	createRepositories,
	relations,
} from "@solid-imager/db";
import { drizzle } from "drizzle-orm/bun-sql";

// The parent provides a one-use connection via stdin and stops this process
// at a deterministic point between the claim and finishAttempt.
const url = await Bun.stdin.text();
assert.equal(new URL(url).hostname, "127.0.0.1");
assert.match(process.argv[3], /\/si-pg18-[^/]+\/pgdata$/);
const client = new SQL(url, { max: 1 });
const [cluster] = await client<
	{ data_directory: string }[]
>`show data_directory`;
assert.equal(cluster.data_directory, process.argv[3]);
const db = drizzle({ client, relations, jit: true });
const { job } = createRepositories(() => db, console);
const [claimed] = await job.claimPending(1);
if (!claimed) throw new Error("No work to interrupt");
if (process.argv[2] === "during") {
	await job.finishAttempt(
		claimed.id,
		1,
		{ status: "completed", result: null },
		claimed.claimToken,
		{
			write: async (tx) => {
				await requireJobTransaction(tx).execute(
					sql`insert into committed_output values (${claimed.id})`,
				);
				console.log(claimed.id);
				await Bun.sleep(20000);
			},
		},
	);
}
if (process.argv[2] === "after") {
	await client`insert into committed_output values (${claimed.id})`;
}
console.log(claimed.id);
await Bun.sleep(20000);
await client.close();
