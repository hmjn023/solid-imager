import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * @param {string} label
 * @param {string[]} flags
 */
function check(label, ...flags) {
	const start = performance.now();
	const folder = mkdtempSync(join(tmpdir(), "si-oracle-"));
	try {
		execFileSync(
			"bun",
			[
				"run",
				"oracle:gaps",
				...flags,
				"--out",
				folder,
				"--package",
				"packages/core",
				"--source",
				"src/domain/search/logic.ts",
				"--seed",
				"7351",
				"--contexts",
				"2",
				"--sample",
				"4",
			],
			{ stdio: "inherit" },
		);
		/** @type {{results: {id:string, outcome:string}[], evidence: {reused:number, audited?:number, differed?:string[]}}} */
		const { results, evidence } = JSON.parse(
			readFileSync(join(folder, "results.json"), "utf8"),
		);
		console.log(label, Math.round(performance.now() - start), "ms", evidence);
		return {
			evidence,
			outcomes: new Map(results.map((item) => [item.id, item.outcome])),
		};
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

const baseline = check("baseline");
const cached = check("cached");
const audit = check("audit", "--audit-reuse", "1");
const fresh = check("fresh", "--no-store");
assert.equal(baseline.outcomes.size, 4);
for (const run of [cached, audit, fresh])
	assert.deepEqual(run.outcomes, baseline.outcomes);
assert.ok(
	cached.evidence.reused > 0,
	"Expected reuse. Check Node SQLite support and environment changes.",
);
assert.ok((audit.evidence.audited ?? 0) > 0, "No cached mutants were audited");
assert.deepEqual(audit.evidence.differed, []);
assert.equal(fresh.evidence.reused, 0);
