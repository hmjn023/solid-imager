import "@solid-imager/core/ark-config";
import { commandSchema } from "../command-schema";
import { Cli } from "incur";
import { type } from "arktype";
import { globalOptionDescriptions, globalOptions } from "../utils.ts";

// The server exposes jobs through the shared API contract. The CLI commands
// remain placeholders until the CLI client wiring is added.

const listOptions = globalOptions.merge({
	limit: "number = 20",
	offset: "number = 0",
	"status?": type(
		"'pending' | 'processing' | 'completed' | 'failed' | 'cancelled'",
	).describe("Filter by status"),
	"type?": type("string").describe("Filter by job type"),
});
const listOptionDescriptions = {
	...globalOptionDescriptions,
	status: "Filter by status",
	type: "Filter by job type",
} as const;

const retryArgs = type({ id: "string" });

const clearOptions = globalOptions.merge({
	status: "'completed' | 'failed' = 'completed'",
});

export const jobCmd = Cli.create("job", {
	description: "Background job management",
})
	.command("list", {
		description: "List active or recent jobs",
		options: commandSchema(listOptions, listOptionDescriptions),
		async run(c) {
			return c.error({
				code: "NOT_IMPLEMENTED",
				message: "Job API is not wired into the CLI yet.",
			});
		},
	})
	.command("retry", {
		description: "Retry a failed job",
		args: commandSchema(retryArgs),
		options: commandSchema(globalOptions, globalOptionDescriptions),
		async run(c) {
			return c.error({
				code: "NOT_IMPLEMENTED",
				message: "Job retry API is not wired into the CLI yet.",
			});
		},
	})
	.command("clear", {
		description: "Clear completed or failed jobs from history",
		options: commandSchema(clearOptions, globalOptionDescriptions),
		async run(c) {
			return c.error({
				code: "NOT_IMPLEMENTED",
				message: "Job clear API is not wired into the CLI yet.",
			});
		},
	});
