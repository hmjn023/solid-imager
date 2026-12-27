import { describe, expect, it, vi } from "vitest";
import {
	changedFiles,
	selectChangedTargets,
} from "../../../scripts/e2e-changed";

const git = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFileSync: git }));

describe("changed E2E tests", () => {
	it("compares the index and working tree to a single commit and includes new files", () => {
		git
			.mockReturnValueOnce("123abc\n")
			.mockReturnValueOnce("staged\0unstaged\0deleted\0")
			.mockReturnValueOnce("new file\nwith newline\0");
		expect(changedFiles("develop")).toEqual([
			"staged",
			"unstaged",
			"deleted",
			"new file\nwith newline",
		]);
		expect(git.mock.calls.map(([, args]) => args)).toEqual([
			["rev-parse", "--verify", "--end-of-options", "develop^{commit}"],
			["diff", "--name-only", "-z", "--no-renames", "123abc", "--"],
			["ls-files", "--others", "--exclude-standard", "-z"],
		]);
	});

	it("does not turn an unknown ref into an empty test selection", () => {
		git.mockImplementationOnce(() => {
			throw new Error("invalid ref");
		});
		expect(() => changedFiles("typo")).toThrow("invalid ref");
	});

	it("skips startup for a clean tree or documentation only", () => {
		for (const files of [[], ["README.md", "docs/example.svg"]]) {
			expect(selectChangedTargets(files)).toEqual({ app: [], components: [] });
		}
	});

	it("keeps app and component spec paths distinct, including ambiguous suffixes", () => {
		expect(
			selectChangedTargets([
				"apps/server/src/tests/e2e/search.responsive.spec.ts",
				"apps/server/src/tests/e2e/jobs-layout.gallery.spec.ts",
			]),
		).toEqual({
			app: ["src/tests/e2e/search.responsive.spec.ts"],
			components: ["src/tests/e2e/jobs-layout.gallery.spec.ts"],
		});
	});

	it("runs standalone fixtures only where they are used", () => {
		expect(selectChangedTargets(["apps/desktop/src/view.ts"])).toEqual({
			app: "desktop-spa",
			components: [],
		});
		expect(
			selectChangedTargets(["apps/server/src/tests/e2e/ui-gallery/src.tsx"]),
		).toEqual({
			app: [],
			components: "all",
		});
	});

	it("unions known screens once and retains SSR, reload and Desktop SPA coverage", () => {
		const plan = selectChangedTargets([
			"apps/server/src/routes/statistics.tsx",
			"packages/ui/src/external-viewer/pixiv-page-reader.tsx",
			"packages/ui/src/screens/manager/character-clustering.tsx",
		]);
		expect(plan.components).toEqual([]);
		expect(plan.app).toEqual(
			expect.arrayContaining([
				"src/tests/e2e/statistics.responsive.spec.ts",
				"src/tests/e2e/pixiv.responsive.spec.ts",
				"src/tests/e2e/danbooru.responsive.spec.ts",
				"src/tests/e2e/character-clustering.responsive.spec.ts",
				"src/tests/e2e/desktop-spa.spec.ts",
				"src/tests/e2e/remaining-route-ssr.spec.ts",
				"src/tests/e2e/route-reload.spec.ts",
			]),
		);
		expect(new Set(plan.app).size).toBe(plan.app.length);
	});

	it("keeps every Desktop SPA case when Web changes are added in either order", () => {
		const desktopSpa = "packages/desktop-spa/src/routes/danbooru/$postId.tsx";
		const only = selectChangedTargets([desktopSpa]);
		expect(only.app).toBe("desktop-spa");
		for (const web of [
			"apps/server/src/routes/statistics.tsx",
			"apps/server/src/infrastructure/api/http-handler.ts",
			"bun.lock",
		]) {
			for (const files of [
				[desktopSpa, web],
				[web, desktopSpa],
			]) {
				const mixed = selectChangedTargets(files);
				expect(mixed.app).toBe("all");
				expect(mixed.fullDesktopSpa).toBe(true);
			}
		}
	});

	it("widens the selection for shared changes, removed specs and mixed projects", () => {
		for (const file of [
			"packages/ui/src/styles/theme.css",
			"packages/backend/src/api/app-router.ts",
			"apps/server/src/app.css",
			"apps/server/src/tests/e2e/ui-gallery/video-player.webm",
			"apps/server/src/tests/e2e/support/test.ts",
			"apps/server/src/tests/e2e/removed.spec.ts",
			"bun.lock",
		]) {
			expect(
				selectChangedTargets(["apps/server/src/routes/statistics.tsx", file]),
			).toEqual({ app: "all", components: "all" });
		}
		expect(
			selectChangedTargets([
				"packages/desktop-spa/src/router.tsx",
				"apps/server/src/routes/statistics.tsx",
			]),
		).toEqual({ app: "all", components: [], fullDesktopSpa: true });
		expect(
			selectChangedTargets([
				"apps/server/src/infrastructure/api/http-handler.ts",
			]),
		).toEqual({ app: "all", components: [] });
	});
});
