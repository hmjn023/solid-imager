import {
	defaultState,
	getSearchConditionFromState,
} from "@solid-imager/core/search";
import { t } from "@solid-imager/i18n";
import { Loading } from "solid-js";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { PresetManager } from "../search/preset-manager";
import { renderComponent } from "./render-component";

test("only overwrites the selected preset after explicit opt-in and preserves the draft name", async ({
	onTestFinished,
}) => {
	const state = { ...defaultState, activePresetId: 7, searchQuery: "lagoon" };
	const value = getSearchConditionFromState(state);
	if (!value) throw new Error("Expected search conditions");
	const preset = { id: 7, name: "Original", createdAt: new Date(), value };
	const client = {
		list: async () => [preset],
		create: vi.fn(async () => preset),
		update: vi.fn(async (id: number, data: { name?: string }) => ({
			...preset,
			id,
			name: data.name ?? preset.name,
		})),
		delete: vi.fn(async () => undefined),
	};
	onTestFinished(
		renderComponent(() => (
			<Loading>
				<PresetManager state={state} presetClient={client} />
			</Loading>
		)),
	);
	const save = { name: t("actions.save"), exact: true };
	await page
		.getByRole("button", { name: t("presetManager.saveAsPreset"), exact: true })
		.click();
	const dialog = page.getByRole("dialog");
	const name = dialog.getByRole("textbox");
	const overwrite = dialog.getByRole("checkbox", {
		name: t("presetManager.overwriteSelected", { name: preset.name }),
	});
	await expect.element(overwrite).not.toBeChecked();
	await name.fill("Draft");
	await overwrite.click();
	await expect.element(name).toHaveValue(preset.name);
	await overwrite.click();
	await expect.element(name).toHaveValue("Draft");
	await overwrite.click();
	const renamed = "current favorites";
	await name.fill(renamed);
	client.list = async () => [{ ...preset, name: renamed }];
	await dialog.getByRole("button", save).click();
	await expect.poll(() => client.update.mock.calls.length).toBe(1);
	expect(client.update).toHaveBeenCalledWith(
		7,
		expect.objectContaining({ name: renamed, value }),
	);
	expect(client.create).not.toHaveBeenCalled();
	await expect
		.element(
			page
				.getByLabelText(t("presetManager.selectAPreset"), { exact: true })
				.getByText(renamed, { exact: true }),
		)
		.toBeVisible();
});
