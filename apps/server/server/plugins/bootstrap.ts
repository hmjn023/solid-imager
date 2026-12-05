import { startBackgroundWorker } from "../../src/infrastructure/bootstrap";

export default function (nitroApp: any) {
	if (process.env.NODE_ENV === "development") return;
	console.log(
		"[Nitro Plugin] Initializing services and starting background worker...",
	);
	startBackgroundWorker();
}
