import { t } from "@solid-imager/i18n";
import { createSignal, createStore } from "solid-js";
import { expect, test, type TestContext, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { RelationsEditor } from "../media/relations-editor";
import { renderComponent } from "./render-component";

const IP_TITLE = "IP";
const ORIGINAL = { id: "ip-1", name: "Forest story" };
const LOCAL = { id: "ip-2", name: "Ocean story" };
const REMOTE = { id: "ip-3", name: "Night story" };

function mountEditor(onTestFinished: TestContext["onTestFinished"]) {
	const [items, setItems] = createSignal([ORIGINAL]);
	const add = vi.fn<(id: string) => void>();
	const remove = vi.fn<(id: string) => void>();
	const emptyGroup = {
		items: [],
		available: [],
		add,
		remove,
		create: async () => ({ id: "new-item" }),
	};
	onTestFinished(
		renderComponent(() => (
			<RelationsEditor
				groups={{
					projects: { ...emptyGroup, title: "Projects" },
					ips: {
						...emptyGroup,
						title: IP_TITLE,
						items: items(),
						available: [ORIGINAL, LOCAL],
					},
					characters: {
						...emptyGroup,
						title: "Characters",
						available: [
							{ id: "c1", name: "Lily", ips: [ORIGINAL] },
							{ id: "c2", name: "Sam", ips: [LOCAL] },
						],
					},
				}}
			/>
		)),
	);

	const dialog = page.getByRole("dialog", {
		name: t("relationsEditor.editRelations"),
	});
	return {
		add,
		remove,
		dialog,
		edit: page.getByRole("button", { name: t("actions.edit"), exact: true }),
		save: dialog.getByRole("button", { name: t("actions.saveChanges") }),
		remote: dialog.getByRole("checkbox", { name: REMOTE.name, exact: true }),
		refresh: () => setItems([ORIGINAL, REMOTE]),
	};
}

test("retains the search field without marking a background relation update as an edit", async ({
	onTestFinished,
}) => {
	const { dialog, edit, save, remote, refresh } = mountEditor(onTestFinished);
	await edit.click();
	const search = dialog.getByRole("searchbox", {
		name: t("relationsEditor.searchValue", { value0: IP_TITLE }),
	});
	await search.fill("Night");
	await expect.element(remote).not.toBeInTheDocument();
	refresh();

	await expect.element(remote).toBeVisible();
	await expect.element(search).toHaveValue("Night");
	await expect.element(search).toHaveFocus();
	await expect.element(save).toBeDisabled();
	await userEvent.keyboard("{Escape}");
	await expect.element(dialog).not.toBeInTheDocument();
	await expect.element(edit).toHaveFocus();

	await edit.click();
	await expect.element(remote).toBeChecked();
});

test("saves only the user's relation changes when an external relation arrives during editing", async ({
	onTestFinished,
}) => {
	const { add, remove, dialog, edit, save, remote, refresh } =
		mountEditor(onTestFinished);
	await edit.click();
	await dialog.getByText(LOCAL.name, { exact: true }).click();
	const local = dialog.getByRole("checkbox", { name: LOCAL.name, exact: true });
	await expect.element(local).toBeChecked();
	refresh();

	await expect.element(remote).toBeVisible();
	await expect.element(local).toBeChecked();
	await save.click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(add).toHaveBeenCalledExactlyOnceWith(LOCAL.id);
	expect(remove).not.toHaveBeenCalled();
});

test("Enter picks an existing match, and only stages a new name when no match exists", async ({
	onTestFinished,
}) => {
	const { dialog, edit } = mountEditor(onTestFinished);
	await edit.click();
	const search = dialog.getByRole("searchbox", {
		name: t("relationsEditor.searchValue", { value0: IP_TITLE }),
	});
	await search.fill("story ＯＣＥＡＮ");
	await userEvent.keyboard("{Enter}");
	const local = dialog.getByRole("checkbox", { name: LOCAL.name, exact: true });
	await expect.element(local).toBeChecked();
	await userEvent.keyboard("{ArrowDown}");
	await expect.element(local).toHaveFocus();
	await userEvent.keyboard(" ");
	await expect.element(local).not.toBeChecked();
	await search.fill("Sky");
	await userEvent.keyboard("{Enter}");
	await expect
		.element(dialog.getByText(t("relationsEditor.valueNew", { value0: "Sky" })))
		.toBeVisible();
});

test("the shared editor preserves pending selections until discard is confirmed", async ({
	onTestFinished,
}) => {
	const { dialog, edit, add, remove } = mountEditor(onTestFinished);
	await edit.click();
	const choice = dialog.getByRole("checkbox", {
		name: LOCAL.name,
		exact: true,
	});
	await choice.click();
	await userEvent.keyboard("{Escape}");
	const confirm = page.getByRole("alertdialog", {
		name: t("relationsEditor.discardChanges"),
	});
	await confirm
		.getByRole("button", { name: t("configScreen.keepEditing") })
		.click();
	await expect.element(choice).toBeChecked();
	await dialog.getByRole("button", { name: t("actions.cancel") }).click();
	await confirm
		.getByRole("button", { name: t("actions.discard"), exact: true })
		.click();
	await expect.element(dialog).not.toBeInTheDocument();
	await expect.element(edit).toHaveFocus();
	await edit.click();
	await expect.element(choice).not.toBeChecked();
	expect(add).not.toHaveBeenCalled();
	expect(remove).not.toHaveBeenCalled();
});

test("limits candidates to the selected IPs and counts automatic links in the save summary", async ({
	onTestFinished,
}) => {
	const { dialog, edit, save, add } = mountEditor(onTestFinished);
	await edit.click();
	await dialog.getByRole("tab", { name: /Characters/ }).click();
	const filter = dialog.getByRole("button", {
		name: t("relationsEditor.selectedIpsOnly"),
	});
	const sam = dialog.getByRole("checkbox", { name: /Sam/ });
	await expect.element(sam).toBeVisible();
	await filter.click();
	await expect.element(sam).not.toBeInTheDocument();
	await expect
		.element(dialog.getByRole("checkbox", { name: /Lily/ }))
		.toBeVisible();
	await expect.element(save).toBeDisabled();
	await filter.click();
	await sam.click();
	await expect
		.element(
			dialog.getByText(
				t("relationsEditor.changes", { added: "2", removed: "0" }),
			),
		)
		.toBeVisible();
	await save.click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(add.mock.calls).toEqual([[LOCAL.id], ["c2"]]);
});

test("virtualizes 600 reactive characters, keeps the selection and reindexes renamed IPs", async ({
	onTestFinished,
}) => {
	const warnings = vi.spyOn(console, "warn");
	onTestFinished(() => {
		warnings.mockRestore();
	});
	const [people, setPeople] = createStore(
		Array.from({ length: 600 }, (_, i) => ({
			id: "person-" + i,
			name: "Person " + i,
			ips: [{ id: "ip-" + (i % 300), name: "Series " + (i % 300) }],
		})),
	);
	const group = {
		items: [],
		available: [],
		add: () => {},
		remove: () => {},
		create: async () => ({ id: "new" }),
	};
	onTestFinished(
		renderComponent(() => (
			<RelationsEditor
				groups={{
					projects: { ...group, title: "Projects" },
					ips: {
						...group,
						title: IP_TITLE,
						available: people.slice(0, 300).map((person) => person.ips[0]),
					},
					characters: { ...group, title: "Characters", available: people },
				}}
			/>
		)),
	);
	await page.getByRole("button", { name: t("actions.edit") }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("tab", { name: /Characters/ }).click();
	const input = dialog.getByRole("searchbox");
	const list = dialog.getByRole("list", {
		name: t("relationsEditor.searchValue", { value0: "Characters" }),
	});
	const last = dialog.getByRole("checkbox", { name: /Person 599/ });
	await expect
		.element(dialog.getByRole("checkbox", { name: /Person 0 / }))
		.toBeVisible();
	await expect.element(last).not.toBeInTheDocument();
	await expect
		.element(list.getByRole("listitem").first())
		.toHaveAttribute("aria-setsize", "600");
	const scroller = list.element().parentElement;
	if (!scroller) throw Error("Missing scroller");
	expect(
		list.element().querySelectorAll("[aria-posinset]").length,
	).toBeLessThan(80);
	scroller.scrollTop = scroller.scrollHeight;
	await expect.element(last).toBeVisible();
	await last.click();
	const remove = dialog.getByRole("button", {
		name: t("relationsEditor.removeSelection", { name: "Person 599" }),
	});
	await input.fill("Series 299");
	await expect.element(remove).toBeVisible();
	await expect.element(last).toBeChecked();
	await expect
		.element(
			dialog.getByText(
				t("relationsEditor.matchCount", { count: "2", total: "600" }),
			),
		)
		.toBeVisible();
	setPeople((rows) => {
		rows[599].ips[0].name = "Renamed";
	});
	await expect.element(last).not.toBeInTheDocument();
	await input.fill("Renamed");
	await expect.element(last).toBeChecked();
	await input.clear();
	await dialog
		.getByRole("button", { name: t("relationsEditor.selectedIpsOnly") })
		.click();
	await expect.element(last).toBeChecked();
	await expect
		.element(dialog.getByRole("checkbox", { name: /Person 299/ }))
		.toBeVisible();
	await remove.click();
	await expect.element(last).not.toBeChecked();
	expect(warnings.mock.calls.flat().join(" ")).not.toContain("HUGE_FAN_IN");
});
