import { parseArgs } from "node:util";
import { closeDatabase, db } from "@solid-imager/backend/db";
import {
	reconcileCharacterIps,
	type ReconcileCharacterIpsReport,
} from "@solid-imager/backend/services/reconcile-character-ips";

const USAGE = `Usage: bun scripts/reconcile-character-ips.ts [options]

Options:
  --dry-run                    Report planned changes without modifying DB or calling Danbooru (default)
  --apply                      Apply changes to the database
  --refetch-danbooru           With --apply, refetch canonical Danbooru copyright tags before deleting legacy rows
  --keep-manual-character-ips  Preserve existing source = 'manual' rows in character_ips for dictionary-known characters
  --skip-character-ips         Skip character_ips reconciliation (allows cleanup when dictionary is empty)
  --limit <n>                  Cap the number of distinct Danbooru posts fetched per run
  --json                       Print only the JSON report
  --help                       Show this help message
`;

function parseLimit(raw: string | undefined): number | undefined {
	if (raw === undefined) return undefined;
	if (!/^[1-9][0-9]*$/.test(raw)) {
		throw new Error(
			`Invalid --limit value: ${raw} (expected a positive integer)`,
		);
	}
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed < 1) {
		throw new Error(
			`Invalid --limit value: ${raw} (expected a positive integer)`,
		);
	}
	return parsed;
}

function formatTextReport(report: ReconcileCharacterIpsReport): string {
	const lines = [
		`Mode: ${report.mode}`,
		`Dictionary characters: ${report.dictionaryCharacterCount}`,
		`Characters matched: ${report.charactersMatched}`,
		`Characters untouched: ${report.charactersUntouched}`,
		`character_ips added: ${report.characterIpsAdded}`,
		`character_ips removed: ${report.characterIpsRemoved}`,
		`Media with legacy character_link: ${report.mediaWithCharacterLink}`,
		`Legacy character_link rows total: ${report.characterLinkRowsTotal}`,
		`Danbooru refetch candidates (unique posts): ${report.danbooruRefetchCandidates}`,
		`Danbooru posts fetched: ${report.danbooruPostsFetched}`,
		`Danbooru posts failed: ${report.danbooruPostsFailed}`,
		`Danbooru posts skipped by --limit: ${report.danbooruPostsSkippedByLimit}`,
		`Danbooru IPs restored: ${report.danbooruIpsRestored}`,
		`Legacy character_link rows deleted: ${report.characterLinkRowsDeleted}`,
		`Legacy character_link rows retained on error: ${report.characterLinkRowsRetainedOnError}`,
	];
	if (report.failures.length > 0) {
		lines.push("Failures:");
		for (const failure of report.failures) {
			lines.push(
				`  post ${failure.postId} (media: ${failure.mediaIds.join(", ")}): ${failure.error}`,
			);
		}
	}
	return `${lines.join("\n")}\n`;
}

const { values } = parseArgs({
	args: process.argv.slice(2),
	strict: true,
	options: {
		"dry-run": { type: "boolean", default: false },
		apply: { type: "boolean", default: false },
		"refetch-danbooru": { type: "boolean", default: false },
		"keep-manual-character-ips": { type: "boolean", default: false },
		"skip-character-ips": { type: "boolean", default: false },
		limit: { type: "string" },
		json: { type: "boolean", default: false },
		help: { type: "boolean", default: false },
	},
});

if (values.help) {
	process.stdout.write(USAGE);
	process.exit(0);
}

if (values["dry-run"] && values.apply) {
	throw new Error("Specify either --dry-run or --apply, not both.");
}

const limit = parseLimit(values.limit);
const apply = values.apply;
const refetchDanbooru = values["refetch-danbooru"];

try {
	const report = await reconcileCharacterIps(db, {
		apply,
		refetchDanbooru,
		keepManualCharacterIps: values["keep-manual-character-ips"],
		skipCharacterIps: values["skip-character-ips"],
		limit,
		onProgress: values.json
			? undefined
			: (event) => {
					const status = event.ok ? "ok" : "failed";
					process.stderr.write(
						`[${event.current}/${event.total}] Danbooru post ${event.postId}: ${status}\n`,
					);
				},
	});

	if (values.json) {
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	} else {
		process.stdout.write(formatTextReport(report));
	}
} finally {
	await closeDatabase();
}
