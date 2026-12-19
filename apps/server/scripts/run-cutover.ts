import { auditRuns } from "../src/infrastructure/jobs/run-audit";
import { destinationFor } from "../src/infrastructure/jobs/run-inventory";
import {
	auditImportRequests,
	inspectRuntime,
	switchRuntime,
	authority,
	switchImports,
} from "@solid-imager/db";
import {
	db,
	closePgliteDatabase,
	ensurePgliteReady,
} from "../src/infrastructure/db";

const [family, action, flag, rawEpoch] = process.argv.slice(2);
if (
	!(family === "runtime" && ["prepare", "retire", "audit"].includes(action)) &&
	(!["imports", "runtime"].includes(family) ||
		!["inspect", "activate", "rollback"].includes(action))
)
	throw new Error(
		"Specify imports|runtime inspect|audit|prepare|retire(runtime only)|activate|rollback",
	);
try {
	await ensurePgliteReady();
	if (action === "audit") {
		console.log(
			JSON.stringify(
				await db.transaction(auditRuns, { isolationLevel: "repeatable read" }),
			),
		);
	} else if (action === "inspect") {
		console.log(
			await db.transaction(async (tx) => {
				if (family === "runtime") {
					const report = await inspectRuntime(tx);
					return {
						...report,
						inventory: report.inventory.map((row) => ({
							...row,
							destination: destinationFor(row.type),
						})),
					};
				}
				const state = await authority(tx, "imports");
				return {
					state,
					diff:
						state.authority === "legacy" ? await auditImportRequests(tx) : null,
				};
			}),
		);
	} else {
		if (flag !== "--writers-stopped" || !/^\d+$/.test(rawEpoch))
			throw new Error(
				"Stop and drain writers. Pass --writers-stopped <expected epoch>",
			);
		console.log(
			family === "runtime"
				? await switchRuntime(
						db,
						action === "prepare" || action === "retire"
							? action
							: action === "activate"
								? "activate"
								: "rollback",
						Number(rawEpoch),
					)
				: await switchImports(
						db,
						action === "activate" ? "dedicated" : "legacy",
						Number(rawEpoch),
					),
		);
	}
} finally {
	await closePgliteDatabase();
}
