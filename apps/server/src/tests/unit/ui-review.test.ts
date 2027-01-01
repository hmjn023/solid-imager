import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { expect, it } from "vitest";
import { reviewScreens } from "../../../scripts/ui-review";
import {
	journeyScenes,
	keyboardScenes,
	keyboardHeight,
	additionalProfiles,
	selectedViewports,
	profileFor,
	journeyScenesFor,
	scenesFor,
	scenes,
	viewports,
} from "../../../scripts/ui-review-scenes";

const issue = {
	scene: "tags",
	control: "保存",
	evidence: "保存ボタンが閉じるボタンと重なっている",
	reference: "relations",
	suggestion: "保存をフッターに移す",
};

it("includes the icon-only filter viewport", () => {
	expect(viewports).toContainEqual({ width: 320, height: 568 });
});

it("restricts captures and review to the requested viewport", () => {
	expect(selectedViewports("")).toEqual(viewports);
	expect(selectedViewports("844")).toEqual([{ width: 844, height: 390 }]);
	expect(() => selectedViewports("845")).toThrow("UI_REVIEW_WIDTH");
});

it("keeps separate artifacts for touch and large text profiles", () => {
	expect(new Set(viewports.map((v) => v.width)).size).toBe(viewports.length);
	expect(
		additionalProfiles.map((v) => [v.width, v.height, v.fontSize]),
	).toEqual([
		[1024, 768, 16],
		[844, 390, 16],
		[412, 915, 24],
		[430, 932, 32],
	]);
});

it.each([
	{ severity: "warning", missing: [], failed: false },
	{ severity: "blocking", missing: [], failed: true },
	{ severity: "warning", missing: ["detail"], failed: true },
])(
	"reviews widths separately and handles $severity with missing $missing",
	async ({ severity, missing, failed }) => {
		const dir = await mkdtemp(join(tmpdir(), "ui-review-"));
		const answer = (width: number) => ({
			journey: Object.fromEntries(
				journeyScenesFor(width).map((scene) => [
					scene,
					scene + " の操作対象が見える",
				]),
			),
			findings: [{ ...issue, severity }],
			unassessable: missing,
		});
		const model = new MockLanguageModelV4({
			doGenerate: async ({ prompt }) => ({
				content: [
					{
						type: "text",
						text: JSON.stringify(
							answer(
								Number.parseInt(
									prompt.find((message) => message.role === "system")
										?.content ?? "",
									10,
								),
							),
						),
					},
				],
				finishReason: { unified: "stop", raw: undefined },
				usage: {
					inputTokens: {
						total: 10,
						noCache: 10,
						cacheRead: undefined,
						cacheWrite: undefined,
					},
					outputTokens: { total: 20, text: 20, reasoning: undefined },
				},
				warnings: [],
			}),
		});
		try {
			for (const { width } of viewports) {
				for (const scene of scenesFor(width))
					await writeFile(join(dir, `${width}-${scene}.png`), scene);
			}
			expect(await reviewScreens(dir, model)).toBe(failed);
			expect(model.doGenerateCalls).toHaveLength(viewports.length);
			for (const [index, { width, height }] of viewports.entries()) {
				const { prompt } = model.doGenerateCalls[index];
				const system = prompt.find(
					(message) => message.role === "system",
				)?.content;
				for (const scene of [
					"tile",
					"focus",
					"tileMenu",
					"bulk",
					"detailMenu",
					"record",
					"register",
					"presets",
					"presetMenu",
					"drawer",
					"find",
					"filterOpen",
					"filterDraft",
					"filterPresets",
					"filterApplied",
					"filterCleared",
					"matches",
					"opened",
					"tagSection",
					"editTag",
					"draftTag",
					"savedTag",
					"returned",
					"longOpened",
					"longDraft",
					"longSaved",
					"imeSearch",
					"imeSearched",
					"imeFilename",
					"imeApplied",
					"imeQuickFilename",
					"imeQuickApplied",
					"imeTag",
					"imeAdded",
					"imeTagQuickAdd",
					"imeTagQuickSaved",
					"imeTagDirect",
					"imeTagDirectSaved",
					"enOpened",
					"enTagDraft",
					"enTagSaved",
					"jaName",
					"jaNameReveal",
					"jaNameCopied",
					"jaNamePath",
					"enName",
					"enNameReveal",
					"enNameCopied",
					"enNamePath",
					"regionTools",
					"regionEmpty",
					"regionPending",
					"regionList",
					"regionBulk",
					"regionPartial",
					"regionSaved",
					"regionEnglishBulk",
					"regionEnglishEditor",
				] as const) {
					expect(scenes).toContain(scene);
					expect(system).toContain(scene);
				}
				expect(scenes.slice(-journeyScenes.length)).toEqual([
					"find",
					"filterOpen",
					"filterDraft",
					"filterPresets",
					"filterApplied",
					"filterCleared",
					"matches",
					"opened",
					"tagSection",
					"editTag",
					"draftTag",
					"savedTag",
					"returned",
					"longOpened",
					"longDraft",
					"longSaved",
					"imeSearch",
					"imeSearched",
					"imeFilename",
					"imeApplied",
					"imeQuickFilename",
					"imeQuickApplied",
					"imeTag",
					"imeAdded",
					"imeTagQuickAdd",
					"imeTagQuickSaved",
					"imeTagDirect",
					"imeTagDirectSaved",
					"enOpened",
					"enTagDraft",
					"enTagSaved",
					"jaName",
					"jaNameReveal",
					"jaNameCopied",
					"jaNamePath",
					"enName",
					"enNameReveal",
					"enNameCopied",
					"enNamePath",
					"regionTools",
					"regionEmpty",
					"regionPending",
					"regionList",
					"regionBulk",
					"regionPartial",
					"regionSaved",
					"regionEnglishBulk",
					"regionEnglishEditor",
				]);
				expect(system).toContain(`${width}×${height} CSS px`);
				const profile = profileFor(width);
				if (profile) {
					expect(system).toContain(profile.label);
					expect(system).toContain(`ルート文字サイズ${profile.fontSize}px`);
					expect(keyboardHeight(width)).toBe(0);
				}
				expect(system).toContain(
					`journey の${journeyScenesFor(width).length}項目`,
				);
				expect(system).toContain("フィルターのアイコン");
				for (const scene of keyboardScenes) {
					expect(scenesFor(width).some((name) => name === scene)).toBe(
						keyboardHeight(width) > 0,
					);
					expect(system?.includes(scene)).toBe(keyboardHeight(width) > 0);
				}
				expect(system).toContain("重なり");
				expect(system).toContain("必要性");
				const user = prompt.find((message) => message.role === "user");
				expect(
					user?.content.filter((part) => part.type === "file"),
				).toHaveLength(scenesFor(width).length);
				expect(
					user?.content
						.filter((part) => part.type === "text")
						.map((part) => part.text),
				).toEqual(scenesFor(width).map((scene) => `${width}-${scene}.png`));
				expect(
					JSON.parse(await readFile(join(dir, `${width}-review.json`), "utf8")),
				).toEqual(answer(width));
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	},
);
