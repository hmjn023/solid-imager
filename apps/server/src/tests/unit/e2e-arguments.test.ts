import { describe, expect, it } from "vitest";
import {
	defaultAppWorkers,
	readPlaywrightSelection,
	desktopSpaSelection,
} from "../../../scripts/e2e-arguments";

describe("E2E test selection", () => {
	it("keeps the default dev smoke selection when listing or changing execution options", () => {
		const selection = readPlaywrightSelection([
			"--list",
			"--headed",
			"-x",
			"--workers",
			"2",
			"--trace",
			"on",
			"--reporter",
			"list",
		]);
		expect(selection).toEqual({
			files: [],
			projects: [],
			withoutProjects: [
				"--list",
				"--headed",
				"-x",
				"--workers",
				"2",
				"--trace",
				"on",
				"--reporter",
				"list",
			],
			listOnly: true,
			hasSelection: false,
		});
	});

	it("keeps file and project filters distinct, including a line and multiple projects", () => {
		const selection = readPlaywrightSelection([
			"pixiv.responsive.spec.ts:51",
			"--project",
			"desktop-spa",
			"responsive-*",
			"--project=desktop",
			"-g",
			"viewer",
		]);
		expect(selection).toEqual({
			files: ["pixiv.responsive.spec.ts:51"],
			projects: ["desktop-spa", "responsive-*", "desktop"],
			withoutProjects: ["pixiv.responsive.spec.ts:51", "-g", "viewer"],
			listOnly: false,
			hasSelection: true,
		});
	});

	it("intersects Desktop SPA-only changes with explicit projects without dropping other options", () => {
		expect(
			desktopSpaSelection(readPlaywrightSelection(["--project=desktop"])),
		).toBeUndefined();
		expect(
			desktopSpaSelection(
				readPlaywrightSelection([
					"--project",
					"desktop",
					"desktop-sp*",
					"--project=responsive-320",
					"-g",
					"reload",
					"--list",
				]),
			),
		).toEqual(["--project=desktop-spa", "-g", "reload", "--list"]);
	});

	it("respects an explicit filter even when no file is provided", () => {
		for (const args of [
			["-g", "focus"],
			["--last-failed"],
			["--test-list=cases.txt"],
		]) {
			expect(readPlaywrightSelection(args).hasSelection).toBe(true);
		}
	});
});

describe("E2E app workers", () => {
	it("keeps dev serial and bounds production workers by available CPUs", () => {
		expect(defaultAppWorkers("dev", [], 16)).toBe(1);
		expect(defaultAppWorkers("production", [], 1)).toBe(1);
		expect(defaultAppWorkers("production", [], 4)).toBe(2);
		expect(defaultAppWorkers("production", [], 16)).toBe(3);
	});

	it("does not provision extra databases for serial projects or a single desktop spec", () => {
		for (const args of [
			["--project=desktop-spa"],
			["app-nav.responsive.spec.ts", "--project=responsive-390"],
			["pixiv.responsive.spec.ts", "--project=desktop-spa"],
			["search-workspace.spec.ts", "--project=desktop"],
			["desktop-spa.spec.ts"],
			["src/tests/e2e/route-reload.spec.ts:28:1", "--reporter", "list"],
		])
			expect(defaultAppWorkers("production", args, 8)).toBe(1);
	});

	it("keeps parallelism for shared specs, file patterns and multiple files", () => {
		expect(
			defaultAppWorkers("production", ["search-workspace.spec.ts"], 8),
		).toBe(2);
		for (const args of [
			["pixiv.responsive.spec.ts", "--project=responsive-*"],
			["pixiv.responsive.spec.ts", "--project=responsive-390"],
			["app-nav.responsive.spec.ts:42"],
			["--project", "desktop-spa", "desktop"],
			["route-reload.spec.ts", "media-http.spec.ts"],
			[".*search.*"],
		])
			expect(defaultAppWorkers("production", args, 8)).toBe(3);
	});
});
