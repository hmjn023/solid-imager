import {
	auditImportRequests,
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
	family !== "imports" ||
	!["inspect", "activate", "rollback"].includes(action)
)
	throw new Error("Specify imports inspect|activate|rollback");
try {
	await ensurePgliteReady();
	if (action === "inspect") {
		console.log(
			await db.transaction(async (tx) => {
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
			await switchImports(
				db,
				action === "activate" ? "dedicated" : "legacy",
				Number(rawEpoch),
			),
		);
	}
} finally {
	await closePgliteDatabase();
}
