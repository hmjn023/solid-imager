import { getErrorMessage } from "@solid-imager/core/utils";
import * as ark from "@solid-imager/core/validation";

export { getErrorMessage };

/** Resolves a CLI server option, allowing hosts with the HTTP scheme omitted. */
export function getServerBaseUrl(url: string): string {
	const base = url || "http://localhost:3000";
	return /^https?:\/\//i.test(base) ? base : `http://${base}`;
}

/**
 * Shared global options for commands
 */
export const globalOptions = ark.object({
	remote: ark
		.string()
		.default("http://localhost:3000")
		.describe("Remote server URL"),
	source: ark.uuid().optional().describe("Media source ID (UUID)"),
});
