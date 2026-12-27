import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const E2E_DIR = "apps/server/src/tests/e2e/";
const ROOT = resolve(import.meta.dirname, "../../..");

export function changedFiles(ref: string, root = ROOT): string[] {
	const git = (...args: string[]) =>
		execFileSync("git", args, { cwd: root, encoding: "utf8" });
	// Resolve a single commit, never a Git option or a revision range. An
	// invalid ref must fail the command rather than produce a false clean run.
	const commit = git(
		"rev-parse",
		"--verify",
		"--end-of-options",
		`${ref}^{commit}`,
	).trim();
	const tracked = git(
		"diff",
		"--name-only",
		"-z",
		"--no-renames",
		commit,
		"--",
	);
	const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
	return (tracked + untracked).split("\0").filter(Boolean);
}

// Only narrow changes at screen boundaries. Shared state, APIs, styles and
// runner changes can affect tests that don't directly import the changed file.
const SCREENS = [
	{
		match:
			/^(?:apps\/server\/src\/routes\/statistics\.tsx|packages\/ui\/src\/screens\/statistics(?:-screen\.tsx|\/))/,
		specs: [
			"statistics.responsive",
			"modern-web-guidance",
			"route-reload",
			"remaining-route-ssr",
		],
	},
	{
		match:
			/^(?:apps\/server\/src\/routes\/(?:pixiv|danbooru)(?:\.tsx|\/)|packages\/ui\/src\/(?:external-viewer\/|screens\/(?:pixiv|danbooru)-screen\.tsx))/,
		specs: [
			"pixiv.responsive",
			"danbooru.responsive",
			"route-reload",
			"remaining-route-ssr",
			"import-review.responsive",
			"import-batch-targets",
			"scalar",
		],
	},
	{
		match:
			/^packages\/ui\/src\/screens\/manager\/character-clustering(?:\.tsx|-start\.tsx|\/)/,
		specs: [
			"character-clustering.responsive",
			"related-media.responsive",
			"desktop-spa",
		],
	},
];

export type ChangedTargets = {
	app: "all" | "desktop-spa" | string[];
	fullDesktopSpa?: true;
	components: "all" | string[];
};

export function selectChangedTargets(
	files: string[],
	root = ROOT,
): ChangedTargets {
	const app = new Set<string>();
	const components = new Set<string>();
	let allApp = false;
	let allComponents = false;
	let desktopSpa = false;
	for (const file of files) {
		if (file.startsWith("docs/") || file.endsWith(".md")) continue;
		// Both the isolated gallery and several app specs load these assets.
		if (
			file === "apps/server/src/app.css" ||
			file === `${E2E_DIR}ui-gallery/video-player.webm`
		) {
			allApp = true;
			allComponents = true;
			continue;
		}
		if (
			file.startsWith("apps/desktop/") ||
			file.startsWith("packages/desktop-spa/") ||
			file.startsWith(`${E2E_DIR}desktop-app/`)
		) {
			desktopSpa = true;
			continue;
		}
		if (
			file.startsWith(`${E2E_DIR}ui-gallery/`) ||
			file.includes(".gallery.spec.ts-snapshots/") ||
			file === "apps/server/playwright.components.config.ts"
		) {
			allComponents = true;
			continue;
		}
		if (
			file.startsWith(E2E_DIR) &&
			/^[\w./-]+\.spec\.ts$/.test(file) &&
			existsSync(resolve(root, file))
		) {
			// Include the directory to prevent search.responsive.spec.ts from
			// also matching embedding-search.responsive.spec.ts.
			const target = file.endsWith(".gallery.spec.ts") ? components : app;
			target.add(file.slice("apps/server/".length));
			continue;
		}
		const screen = SCREENS.find(({ match }) => match.test(file));
		if (screen && existsSync(resolve(root, file))) {
			for (const spec of screen.specs) app.add(`src/tests/e2e/${spec}.spec.ts`);
			continue;
		}
		allApp = true;
		if (!file.startsWith("apps/server/src/") || file.startsWith(E2E_DIR))
			allComponents = true;
	}
	// Unioning a project filter and file filters on the CLI would instead
	// intersect them. Run all app tests for mixed Desktop SPA and Web changes.
	const broad =
		allApp ||
		(desktopSpa && app.size > 0) ||
		[...app].some((spec) => !existsSync(resolve(root, "apps/server", spec)));
	return {
		app: broad ? "all" : desktopSpa ? "desktop-spa" : [...app],
		// Mixed changes lose --project=desktop-spa. Keep its coverage independently
		// without enabling the full Web viewport matrix.
		...(broad && desktopSpa ? { fullDesktopSpa: true } : {}),
		components: allComponents ? "all" : [...components],
	};
}
