import {
	ensurePgliteReady,
	startBackgroundWorker,
} from "../../src/infrastructure/bootstrap";

export default async function () {
	if (process.env.NODE_ENV === "development") return;
	console.log(
		"[Nitro Plugin] Initializing services and starting background worker...",
	);
	await ensurePgliteReady();
	startBackgroundWorker();
}
