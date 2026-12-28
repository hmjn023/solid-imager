import { routeApi } from "./support/api";
import {
	mediaPath,
	E2E_SIMILAR_MEDIA_ID,
	E2E_SOURCE_ID,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

test("registers and edits an outfit from media details", async ({ page }) => {
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page.getByRole("button", { name: "生成プリセット" }).click();
	const dialog = page.getByRole("dialog", { name: "生成プリセット" });
	await dialog
		.getByRole("button", { name: "この画像を衣装として登録" })
		.click();
	await dialog.getByLabel("プリセット名").fill("coat-e2e");
	await dialog.getByLabel("正のプロンプト").fill("blue coat");
	await dialog.getByRole("button", { name: "保存", exact: true }).click();
	await expect(dialog.getByText("coat-e2e", { exact: true })).toBeVisible();
	await dialog.getByRole("button", { name: "編集", exact: true }).click();
	await expect(dialog.getByLabel("正のプロンプト")).toHaveValue("blue coat");
	await expect(dialog.getByLabel("種別")).toHaveValue("outfit");
	await dialog.getByRole("button", { name: "キャンセル" }).click();
	page.once("dialog", (d) => d.accept());
	await dialog.getByRole("button", { name: "削除", exact: true }).click();
	await expect(dialog.getByText("coat-e2e", { exact: true })).toHaveCount(0);
});

test("retains the original character when changing an outfit and can cancel", async ({
	page,
	browserHealth,
}) => {
	const id = crypto.randomUUID();
	const character = {
		id: crypto.randomUUID(),
		name: "Alice",
		kind: "character",
		positivePrompt: "alice",
		negativePrompt: "",
		references: [],
		loras: [],
		models: [],
	};
	const coat = {
		...character,
		id: crypto.randomUUID(),
		name: "Coat",
		kind: "outfit",
		positivePrompt: "coat",
	};
	const dress = {
		...coat,
		id: crypto.randomUUID(),
		name: "Dress",
		positivePrompt: "dress",
		missingReferences: [],
		missingCharacter: false,
	};
	const historicalRef = {
		sourceId: E2E_SOURCE_ID,
		mediaId: E2E_SIMILAR_MEDIA_ID,
	};
	const settings = {
		presets: [character, coat],
		positive: "sky",
		negative: "",
		useReferences: true,
		useLoras: true,
		references: [historicalRef],
		seed: 1,
	};
	const snapshot = {
		settings,
		revision: "rev",
		model: "Anima",
		positive: "alice, coat, sky",
		negative: "",
		loras: [],
		references: [],
		changes: ["90.value"],
	};
	await routeApi(page, "generation/history", (route) =>
		route.fulfill({
			json: {
				id,
				sourceId: crypto.randomUUID(),
				mediaId: crypto.randomUUID(),
				promptId: "prompt",
				snapshot,
				output: {
					artifactId: "a",
					node: "1",
					row: 1,
					batch: 0,
					positive: "alice",
					negative: "",
					seed: "123",
				},
			},
		}),
	);
	await routeApi(page, "generationPresets/list", (route) =>
		route.fulfill({ json: [dress] }),
	);
	await routeApi(page, "generation/prepare", async (route) => {
		const data = route.request().postDataJSON();
		expect(data.references).toEqual([historicalRef]);
		expect(data.excludePresetReferences).toBeUndefined();
		expect(data.presets.map((p: { name: string }) => p.name)).toEqual([
			"Alice",
			"Dress",
		]);
		expect(data).toMatchObject({ seed: 123, row: 1, revision: "rev" });
		await route.fulfill({
			json: {
				id,
				snapshot: {
					...snapshot,
					settings: data,
					positive: "alice, dress, sky",
				},
			},
		});
	});
	let rejected = false;
	await routeApi(page, "generation/run", (route) => {
		if (!rejected) {
			rejected = true;
			browserHealth.allowResponseFailure("/api/generation/" + id + "/run");
			browserHealth.allowConsole(
				/Failed to load resource: the server responded with a status of 400/,
			);
			return route.fulfill({ status: 400, json: { message: "expired" } });
		}
		return route.fulfill({
			json: { promptId: "x", status: "pending", outputs: [] },
		});
	});
	await routeApi(page, "generation/status", (route) =>
		route.fulfill({ json: { promptId: "x", status: "pending", outputs: [] } }),
	);
	await routeApi(page, "generation/cancel", (route) =>
		route.fulfill({
			json: { promptId: "x", status: "cancelled", outputs: [] },
		}),
	);
	await page.goto(mediaPath());
	await waitForAppHydration(page);
	await page
		.getByRole("button", { name: "画像生成", exact: true })
		.first()
		.click();
	const panel = page.getByRole("dialog", { name: "生成条件と実行" });
	const exclude = panel.getByRole("checkbox", {
		name: "プリセットの参照を外す",
	});
	await exclude.check();
	await panel.getByText("生成当時の条件を復元").click();
	await expect(exclude).not.toBeChecked();
	await panel.getByText("Dress", { exact: true }).click();
	const historicalButton = panel.getByRole("button", {
		name: new RegExp(E2E_SIMILAR_MEDIA_ID),
	});
	await expect(historicalButton).toHaveAttribute("aria-pressed", "true");
	await historicalButton.click();
	await expect(historicalButton).toHaveAttribute("aria-pressed", "false");
	await historicalButton.click();
	await expect(historicalButton).toHaveAttribute("aria-pressed", "true");
	await panel.getByText("合成結果と変更箇所を確認").click();
	await expect(panel.getByText("alice, dress, sky")).toBeVisible();
	await panel.getByText("この条件で生成").click();
	await expect(panel.getByText("同じ実行 ID で再接続")).toBeVisible();
	page.once("dialog", (dialog) => dialog.accept());
	await panel.getByText("実行の追跡を終了").click();
	await expect(panel.getByText("この条件で生成")).toHaveCount(0);
	await panel.getByText("合成結果と変更箇所を確認").click();
	await panel.getByText("この条件で生成").click();
	await panel.getByText("生成を中止").click();
	await expect(panel.getByText(/cancelled/)).toBeVisible();
});
