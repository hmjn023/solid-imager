import "@solid-imager/core/ark-config";
import { apiPathPattern, apiRequest } from "./support/api";
import { randomUUID } from "node:crypto";
import { uuidSchema } from "@solid-imager/core/primitives";
import { type } from "arktype";
import { E2E_PRIMARY_MEDIA_ID, E2E_SOURCE_NAME } from "./support/fixture";
import { selectManagerCategory } from "./support/manager-navigation";
import { expect, test, waitForAppHydration } from "./support/test";

const entityIdResponse = type({ id: uuidSchema });

test("manager source selectors expose all sources only where supported", async ({
	page,
}) => {
	await page.goto("/manager");
	await waitForAppHydration(page);

	const source = page.getByRole("combobox", { name: /^対象ソース(?: |$)/ });
	const allSources = page.getByRole("option", {
		name: "すべてのソース",
		exact: true,
	});
	const localSource = page.getByRole("option", {
		name: E2E_SOURCE_NAME,
		exact: true,
	});
	for (const category of ["一括タグ付け", "ベクトル抽出", "重複検出"]) {
		await selectManagerCategory(page, category);
		await expect(source).toHaveText("すべてのソース");
		await source.click();
		await expect(allSources).toHaveAttribute("aria-selected", "true");
		await localSource.click();
		await expect(source).toHaveText(E2E_SOURCE_NAME);
		await source.click();
		await localSource.click();
		await expect(source).toHaveText(E2E_SOURCE_NAME);
		if (await allSources.isVisible()) await page.keyboard.press("Escape");
		await source.click();
		await allSources.click();
		await expect(source).toHaveText("すべてのソース");
	}

	await selectManagerCategory(page, "サムネイル");
	await expect(
		page.getByRole("button", { name: "不足するサムネイルを生成" }),
	).toBeDisabled();
	await source.click();
	await expect(localSource).toBeVisible();
	await expect(allSources).toHaveCount(0);
});

test("manager character form keeps selected IPs and recovers an Enter submission", async ({
	browserHealth,
	page,
	client: request,
}) => {
	const suffix = randomUUID().slice(0, 8);
	const firstIpName = `Manager IP A ${suffix}`;
	const secondIpName = `Manager IP B ${suffix}`;
	const characterName = `Manager character ${suffix}`;
	const updatedName = `Updated ${characterName}`;
	const ipIds: string[] = [];
	let characterId: string | undefined;
	const release = Promise.withResolvers<void>();
	let submissions = 0;

	try {
		for (const name of [firstIpName, secondIpName]) {
			const result = await apiRequest(request, "ips/create", { name });
			expect(result.ok()).toBe(true);
			ipIds.push(entityIdResponse.assert(await result.json()).id);
		}
		const character = await apiRequest(request, "characters/create", {
			name: characterName,
			ipIds: [ipIds[0]],
		});
		expect(character.ok()).toBe(true);
		characterId = entityIdResponse.assert(await character.json()).id;

		const updateUrl = apiPathPattern("characters/update");
		browserHealth.allowResponseFailure(apiPathPattern("characters/update"));
		browserHealth.allowConsole(/Failed to load resource:.*503/);
		await page.route(updateUrl, async (route) => {
			submissions++;
			if (submissions > 1) {
				await route.continue();
				return;
			}
			await release.promise;
			await route.fulfill({
				status: 503,
				json: {
					defined: false,
					code: "SERVICE_UNAVAILABLE",
					status: 503,
					message: "Manager save temporarily unavailable",
				},
			});
		});

		await page.goto("/manager");
		await waitForAppHydration(page);
		await selectManagerCategory(page, "キャラクター");
		await expect(page.locator('[data-entity-view="grid"]')).toBeVisible();
		await page.getByRole("button", { name: "リスト表示" }).click();
		await expect(page.locator('[data-entity-view="list"]')).toBeVisible();
		await page.getByRole("searchbox").fill(characterName);
		await page
			.getByRole("button", { name: characterName, exact: true })
			.click();
		const dialog = page.getByRole("dialog", { name: "キャラクターを編集" });
		const firstIp = dialog.getByRole("button", {
			name: `「${firstIpName}」を選択から外す`,
			exact: true,
		});
		const secondIp = dialog.getByRole("button", {
			name: `「${secondIpName}」を選択から外す`,
			exact: true,
		});
		await expect(firstIp).toBeVisible();
		const ipPicker = dialog.getByRole("searchbox", { name: "IPを検索" });
		const choice = dialog.getByRole("checkbox", {
			name: secondIpName,
			exact: true,
		});
		await expect(choice).toBeVisible();
		await ipPicker.fill(secondIpName);
		await choice.check();
		await expect(secondIp).toBeVisible();
		await expect(ipPicker).toHaveValue(secondIpName);
		await expect(
			dialog.getByRole("button", { name: "保存", exact: true }),
		).toBeInViewport();
		await firstIp.click();
		await expect(firstIp).toHaveCount(0);
		await expect(secondIp).toBeVisible();

		const name = dialog.getByRole("textbox", { name: "名前", exact: true });
		await name.fill(updatedName);
		const discard = page.getByRole("alertdialog", {
			name: "未保存の変更を破棄しますか？",
		});
		await name.press("Escape");
		await expect(discard).toBeVisible();
		await discard.getByRole("button", { name: "編集を続ける" }).click();
		await expect(discard).toBeHidden();
		await expect(name).toHaveValue(updatedName);
		await expect(secondIp).toBeVisible();
		await name.press("Enter");
		await expect(
			dialog.getByRole("button", { name: "保存中..." }),
		).toBeDisabled();
		await expect(
			dialog.getByRole("button", { name: "閉じる", exact: true }),
		).toBeDisabled();
		await page.keyboard.press("Escape");
		await page.mouse.click(2, 2);
		await expect(dialog).toBeVisible();
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		await expect.poll(() => submissions).toBe(1);

		release.resolve();
		await expect(dialog.getByRole("alert")).toContainText(
			"Manager save temporarily unavailable",
		);
		await expect(name).toHaveValue(updatedName);
		await expect(secondIp).toBeVisible();
		await name.press("Enter");
		await expect(dialog).toBeHidden();
		await expect(page.locator('[data-slot="dialog-backdrop"]')).toHaveCount(0);

		await page.getByRole("button", { name: updatedName, exact: true }).click();

		await expect(firstIp).toHaveCount(0);
		await expect(ipPicker).toHaveValue("");
		await expect(secondIp).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(discard).toBeHidden();
		expect(submissions).toBe(2);
	} finally {
		release.resolve();
		if (characterId) {
			await apiRequest(request, "characters/delete", { id: characterId });
		}
		for (const id of ipIds) {
			await apiRequest(request, "ips/delete", { id });
		}
	}
});

test("IP covers and library tags keep independent views and open editors directly @390", async ({
	page,
	client,
}) => {
	const name = "Work " + randomUUID();
	const tagName = "Tag " + randomUUID();
	const ip = await apiRequest(client, "ips/create", { name });
	await expect(ip).toBeOK();
	const { id: ipId } = entityIdResponse.assert(await ip.json());
	try {
		await expect(
			await apiRequest(client, "ips/addToMedia", {
				ipId,
				mediaId: E2E_PRIMARY_MEDIA_ID,
			}),
		).toBeOK();
		await page.goto("/manager");
		await selectManagerCategory(page, "IP");
		const item = page.getByRole("button", { name, exact: true });
		await expect(item.locator("img")).toBeVisible();
		await page
			.getByRole("button", { name: name + "の操作", exact: true })
			.click();
		await page.getByRole("menuitem", { name: "代表画像を選択" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.locator("img").first().click();
		await expect(dialog).toBeHidden();
		await item.click();
		await expect(dialog.getByLabel("名前", { exact: true })).toHaveValue(name);
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await selectManagerCategory(page, "タグ");
		await page
			.getByRole("button", { name: "タグを新規作成", exact: true })
			.click();
		await dialog.getByLabel("名前", { exact: true }).fill(tagName);
		await dialog.getByRole("button", { name: "保存", exact: true }).click();
		const tag = page.getByRole("button", { name: tagName, exact: true });
		await expect(tag).toBeVisible();
		await expect(
			page.locator('[data-category="tags"][data-entity-view="list"]'),
		).toBeVisible();
		await page
			.getByRole("button", { name: "グリッド表示", exact: true })
			.click();
		await selectManagerCategory(page, "IP");
		await page.getByRole("button", { name: "リスト表示", exact: true }).click();
		await selectManagerCategory(page, "タグ");
		await expect(
			page.locator('[data-category="tags"][data-entity-view="grid"]'),
		).toBeVisible();
		await tag.click();
		await dialog.getByLabel("名前", { exact: true }).fill(tagName + " edited");
		await dialog.getByRole("button", { name: "保存", exact: true }).click();
		await page
			.getByRole("button", { name: tagName + " editedの操作", exact: true })
			.click();
		await page.getByRole("menuitem", { name: "削除", exact: true }).click();
		await page
			.getByRole("alertdialog")
			.getByRole("button", { name: "削除", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: tagName + " edited", exact: true }),
		).toHaveCount(0);
		await selectManagerCategory(page, "IP");
		await expect(
			page.locator('[data-category="ips"][data-entity-view="list"]'),
		).toBeVisible();
	} finally {
		await apiRequest(client, "ips/delete", { id: ipId });
	}
});
