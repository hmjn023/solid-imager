import { t } from "@solid-imager/i18n";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createAppShortcut } from "../shortcuts/create-app-shortcut";
import { ShortcutHint } from "../shortcuts/shortcut-kbd";
import {
	HINT_MODE_KEY,
	ShortcutPreferencesProvider,
} from "../shortcuts/preferences-provider";
import { SHORTCUT_PREFERENCES_STORAGE_KEY } from "../shortcuts/preferences-storage";
import { ShortcutSettingsPanel } from "../shortcuts/shortcut-settings-panel";
import { renderComponent } from "./render-component";

function GridShortcut(props: { onTrigger: () => void }) {
	createAppShortcut("viewGrid", () => props.onTrigger());
	return null;
}

test("rejects a conflicting shortcut and applies the replacement across mounts", async ({
	onTestFinished,
}) => {
	const savedPreferences = localStorage.getItem(
		SHORTCUT_PREFERENCES_STORAGE_KEY,
	);
	let dispose: (() => void) | undefined;
	onTestFinished(() => {
		dispose?.();
		if (savedPreferences === null) {
			localStorage.removeItem(SHORTCUT_PREFERENCES_STORAGE_KEY);
		} else {
			localStorage.setItem(SHORTCUT_PREFERENCES_STORAGE_KEY, savedPreferences);
		}
	});
	localStorage.removeItem(SHORTCUT_PREFERENCES_STORAGE_KEY);

	const onGrid = vi.fn();
	const mountSettings = () =>
		renderComponent(() => (
			<ShortcutPreferencesProvider>
				<ShortcutSettingsPanel />
				<GridShortcut onTrigger={onGrid} />
			</ShortcutPreferencesProvider>
		));
	dispose = mountSettings();
	const gridLabel = t("actions.gridView");
	const listLabel = t("actions.listView");
	const gridBinding = page.getByRole("textbox", {
		name: gridLabel,
		exact: true,
	});
	const listBinding = page.getByRole("textbox", {
		name: listLabel,
		exact: true,
	});
	const heading = page.getByRole("heading", {
		name: t("configScreen.keyboardShortcuts"),
		exact: true,
	});
	const feedback = page.getByRole("status");
	const pressNonConvert = (target: Element) => {
		const options = {
			key: "NonConvert",
			code: "NonConvert",
			bubbles: true,
			cancelable: true,
		};
		target.dispatchEvent(new KeyboardEvent("keydown", options));
		target.dispatchEvent(new KeyboardEvent("keyup", options));
	};
	await expect.element(gridBinding).toHaveValue("1");
	await expect.element(listBinding).toHaveValue("2");
	gridBinding.element().focus();
	await userEvent.keyboard("{Enter}");
	await expect
		.element(feedback)
		.toHaveTextContent(
			t("shortcutSettingsPanel.recordingPressTheNewShortcutEscapeToCancelOr"),
		);
	await userEvent.keyboard("2");
	await expect.element(feedback).toHaveTextContent(
		t(
			"shortcutSettingsPanel.conflictValueIsAlreadyAssignedToValueTheShortcut",
			{
				value0: "2",
				value1: listLabel,
			},
		),
	);
	await expect.element(gridBinding).toHaveAttribute("aria-invalid", "true");
	await expect.element(gridBinding).toHaveValue("1");
	await expect.element(listBinding).toHaveValue("2");

	await gridBinding.click();
	pressNonConvert(gridBinding.element());
	await expect.element(gridBinding).toHaveValue("NonConvert");
	await expect.element(gridBinding).not.toHaveAttribute("aria-invalid");
	await expect.element(feedback).toHaveTextContent(
		t("shortcutSettingsPanel.valueWasUpdatedForThisDevice", {
			value0: gridLabel,
		}),
	);
	await heading.click();
	await userEvent.keyboard("1");
	expect(onGrid).not.toHaveBeenCalled();
	pressNonConvert(heading.element());
	expect(onGrid).toHaveBeenCalledTimes(1);

	dispose();
	dispose = mountSettings();
	await expect.element(gridBinding).toHaveValue("NonConvert");
	await heading.click();
	pressNonConvert(heading.element());
	expect(onGrid).toHaveBeenCalledTimes(2);
});

test("sizes shortcut recording inputs for narrow and desktop viewports", async ({
	onTestFinished,
}) => {
	await page.viewport(390, 844);
	onTestFinished(
		renderComponent(() => (
			<ShortcutPreferencesProvider>
				<ShortcutSettingsPanel />
			</ShortcutPreferencesProvider>
		)),
	);
	const input = page.getByRole("textbox", {
		name: t("actions.gridView"),
		exact: true,
	});
	await expect.element(input).toHaveStyle({ height: "44px" });
	await page.viewport(1024, 768);
	await expect.element(input).toHaveStyle({ height: "36px" });
});

function LibraryHint() {
	createAppShortcut("goLibrary", () => {});
	return <ShortcutHint shortcutId="goLibrary" />;
}

test("reveals registered hints on hold and remembers the display mode", async ({
	onTestFinished,
}) => {
	const previous = localStorage.getItem(HINT_MODE_KEY);
	localStorage.removeItem(HINT_MODE_KEY);
	const mount = () =>
		renderComponent(() => (
			<ShortcutPreferencesProvider>
				<ShortcutSettingsPanel />
				<LibraryHint />
			</ShortcutPreferencesProvider>
		));
	let dispose = mount();
	onTestFinished(() => {
		dispose();
		if (previous === null) localStorage.removeItem(HINT_MODE_KEY);
		else localStorage.setItem(HINT_MODE_KEY, previous);
	});
	const select = page.getByRole("combobox", {
		name: t("shortcutSettingsPanel.hints"),
	});
	const hint = page.getByText("Alt+1", { exact: true });
	await expect.element(select).toHaveValue("matching");
	await expect.element(hint).not.toBeInTheDocument();
	await userEvent.keyboard("{Alt>}");
	try {
		await expect.element(hint).toBeVisible();
	} finally {
		await userEvent.keyboard("{/Alt}");
	}
	await expect.element(hint).not.toBeInTheDocument();
	await select.selectOptions("all");
	await expect.element(hint).toBeVisible();
	dispose();
	dispose = mount();
	await expect.element(select).toHaveValue("all");
	await select.selectOptions("off");
	await expect.element(hint).not.toBeInTheDocument();
});
