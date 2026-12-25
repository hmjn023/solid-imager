import "@solid-imager/core/ark-config";
import { uuidSchema } from "@solid-imager/core/primitives";
import { getErrorMessage } from "@solid-imager/core/utils";
import { type } from "arktype";

export { getErrorMessage };

/** Resolves a CLI server option, allowing hosts with the HTTP scheme omitted. */
export function getServerBaseUrl(url: string): string {
	const base = url || "http://localhost:3000";
	return /^https?:\/\//i.test(base) ? base : `http://${base}`;
}

/**
 * Shared global options for commands
 */
export const globalOptions = type({
	remote: type("string")
		.describe("Remote server URL")
		.default("http://localhost:3000"),
	"source?": uuidSchema.describe("Media source ID (UUID)"),
});

export const globalOptionDescriptions = {
	remote: "Remote server URL",
	source: "Media source ID (UUID)",
} as const;
