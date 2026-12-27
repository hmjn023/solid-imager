import { matchesGlob } from "node:path";

// Playwright takes positional file filters as well as flags that select tests.
// Consume values of other flags so a reporter, worker count or trace mode
// cannot accidentally turn a smoke run into a full dev run.
const selectionOptions = new Set([
	"--config",
	"-c",
	"--grep",
	"-g",
	"--grep-invert",
	"-G",
	"--project",
	"--last-failed",
	"--only-changed",
	"--shard",
	"--test-list",
	"--test-list-invert",
]);
const optionsWithValue = new Set([
	"--add-reporter",
	"--browser",
	"--config",
	"-c",
	"--global-timeout",
	"--grep",
	"-g",
	"--grep-invert",
	"-G",
	"--last-failed-file",
	"--max-failures",
	"--output",
	"--repeat-each",
	"--reporter",
	"--retries",
	"--run-agents",
	"--shard",
	"--test-list",
	"--test-list-invert",
	"--timeout",
	"--trace",
	"--tsconfig",
	"--ui-host",
	"--ui-port",
	"--update-source-method",
	"--workers",
	"-j",
]);
const optionsWithOptionalValue = new Set([
	"--debug",
	"--only-changed",
	"--shuffle",
	"--update-snapshots",
	"-u",
]);

export function readPlaywrightSelection(args: string[]) {
	const projects: string[] = [];
	const projectArgs = new Set<number>();
	const files: string[] = [];
	let hasSelectionOption = false;
	let listOnly = false;
	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		// Playwright passes everything after this delimiter through to the tests.
		if (arg === "--") break;
		if (!arg.startsWith("-")) {
			files.push(arg);
			continue;
		}
		const option = arg.startsWith("--")
			? arg.split("=", 1)[0]
			: arg.slice(0, 2);
		if (selectionOptions.has(option)) hasSelectionOption = true;
		if (option === "--list") listOnly = true;
		if (option === "--project") {
			projectArgs.add(index);
			if (arg !== option) {
				projects.push(arg.slice("--project=".length));
			} else {
				while (args[index + 1] && !args[index + 1].startsWith("-")) {
					projects.push(args[++index]);
					projectArgs.add(index);
				}
			}
			continue;
		}
		if (arg !== option) continue;
		const next = args[index + 1];
		if (
			optionsWithValue.has(option) ||
			(optionsWithOptionalValue.has(option) && next && !next.startsWith("-"))
		) {
			index++;
		}
	}
	return {
		projects,
		withoutProjects: args.filter((_, index) => !projectArgs.has(index)),
		files,
		listOnly,
		hasSelection: hasSelectionOption || files.length > 0,
	};
}

// Multiple --project flags form a union. Replace them with their intersection
// with the affected project before handing the selection back to Playwright.
export function desktopSpaSelection(
	selection: ReturnType<typeof readPlaywrightSelection>,
) {
	if (
		selection.projects.length &&
		!selection.projects.some((name) =>
			matchesGlob("desktop-spa", name.toLowerCase()),
		)
	)
		return;
	return ["--project=desktop-spa", ...selection.withoutProjects];
}

// Provision servers only when the selected tests can use parallel workers.
// Playwright applies an explicit --workers/-j after these config defaults.
export function defaultAppWorkers(
	mode: "dev" | "production",
	args: string[],
	cpus: number,
): number {
	if (mode === "dev") return 1;
	const { files, projects } = readPlaywrightSelection(args);
	const limit = Math.max(1, Math.min(3, Math.floor(cpus / 2)));
	if (
		projects.length &&
		projects.every((name) => name.toLowerCase() === "desktop-spa")
	)
		return 1;
	if (
		files.length === 1 &&
		/^[\w./-]+\.spec\.ts(?::\d+(?::\d+)?)?$/i.test(files[0])
	) {
		// Pixiv cases run independently within a single responsive project.
		if (/(?:^|\/)pixiv\.responsive\.spec\.ts$/i.test(files[0])) return limit;
		if (projects.length === 1 && /^[\w-]+$/.test(projects[0])) return 1;
		// search-workspace is shared by desktop and Desktop SPA.
		if (/search-workspace\.spec\.ts/i.test(files[0])) return Math.min(limit, 2);
		if (!/\.responsive\.spec\.ts/i.test(files[0])) return 1;
	}
	return limit;
}
