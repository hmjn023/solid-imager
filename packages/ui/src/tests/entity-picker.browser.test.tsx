import { EntityChoice } from "../entities/entity-choice";
import { createSignal } from "solid-js";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { t } from "@solid-imager/i18n";
import { EntityPicker } from "../entities/entity-picker";
import { renderComponent } from "./render-component";

const characters = [
	...Array.from({ length: 150 }, (_, i) => ({
		id: String(i),
		name: "Character " + i,
	})),
	{ id: "a", name: "Mira", ips: [{ name: "Night Sky" }] },
	{ id: "b", name: "Mira", ips: [{ name: "Spring" }] },
];

test("filters past 100 entries by IP and name, selects by ID and removes chips", async ({
	onTestFinished,
}) => {
	const [ids, setIds] = createSignal(["0"]);
	onTestFinished(
		renderComponent(() => (
			<EntityPicker
				multiple
				items={characters}
				label="Characters"
				placeholder="Search"
				value={ids()}
				onChange={setIds}
			/>
		)),
	);
	const input = page.getByRole("combobox", { name: "Characters" });
	await input.fill("sky ＭＩ");
	await expect
		.element(page.getByRole("option", { name: /Night Sky/ }))
		.toBeVisible();
	await userEvent.keyboard("{Enter}");
	await expect.poll(ids).toEqual(["0", "a"]);
	await userEvent.keyboard("{Escape}");
	await expect.element(input).toHaveAttribute("aria-expanded", "false");
	await page
		.getByRole("button", {
			name: t("relationsEditor.removeSelection", { name: "Mira" }),
		})
		.click();
	expect(ids()).toEqual(["0"]);
});
test("keeps the original selection on Escape and can clear it explicitly", async ({
	onTestFinished,
}) => {
	const [value, setValue] = createSignal("a");
	onTestFinished(
		renderComponent(() => (
			<EntityPicker
				items={characters}
				label="Character"
				placeholder="Search"
				value={value()}
				onChange={setValue}
			/>
		)),
	);
	const input = page.getByRole("combobox", { name: "Character" });
	await expect.poll(value).toBe("a");
	await expect.element(input).toHaveValue("Mira");
	await input.fill("missing");
	await expect
		.element(page.getByText(t("relationsEditor.noMatches")))
		.toBeVisible();
	await userEvent.keyboard("{Escape}");
	await expect.poll(value).toBe("a");
	await expect.element(input).toHaveValue("Mira");
	await input.fill("spring");
	await page.getByRole("option", { name: /Spring/ }).click();
	await expect.poll(value).toBe("b");
	await page.getByRole("button", { name: t("actions.clearSelection") }).click();
	await expect.poll(value).toBe("");
});

test("name filters retain unlisted selections and find every IP for a shared name", async ({
	onTestFinished,
}) => {
	const [names, setNames] = createSignal(["Unlisted"]);
	onTestFinished(
		renderComponent(() => (
			<EntityPicker
				multiple
				byName
				items={characters}
				label="Characters"
				placeholder="Search"
				value={names()}
				onChange={setNames}
			/>
		)),
	);
	const input = page.getByRole("combobox", { name: "Characters" });
	await input.fill("night");
	await page.getByRole("option", { name: /Spring/ }).click();
	await expect.poll(names).toEqual(["Unlisted", "Mira"]);
	await input.fill("spring");
	await page.getByRole("option", { name: /Night Sky/ }).click();
	await expect.poll(names).toEqual(["Unlisted"]);
});

test("reaches the end of the unfiltered list and returns to the first match after typing", async ({
	onTestFinished,
}) => {
	const [ids, setIds] = createSignal<string[]>([]);
	onTestFinished(
		renderComponent(() => (
			<div class="w-64">
				<EntityPicker
					multiple
					items={characters}
					label="Characters"
					placeholder="Search"
					value={ids()}
					onChange={setIds}
				/>
			</div>
		)),
	);
	const input = page.getByRole("combobox", { name: "Characters" });
	await input.click();
	const list = page.getByRole("listbox");
	await expect
		.element(page.getByRole("option", { name: "Character 0", exact: true }))
		.toBeVisible();
	const scroll = list.element();
	scroll.scrollTop = scroll.scrollHeight;
	await expect
		.element(page.getByRole("option", { name: /Spring/ }))
		.toBeVisible();
	await input.fill("Character 1");
	await expect
		.element(page.getByRole("option", { name: "Character 1", exact: true }))
		.toBeVisible();
	await userEvent.keyboard("{Enter}");
	await expect.poll(ids).toEqual(["1"]);
});

test("popup spans the whole control and wrapped names leave room for the next option", async ({
	onTestFinished,
}) => {
	const long = "星巡りのアトリエ 外伝 " + "夜空の観測日誌".repeat(10);
	const items = [
		{ id: "1", name: long },
		{ id: "2", name: "海辺の図書館" },
	];
	onTestFinished(
		renderComponent(() => (
			<div class="w-96">
				<EntityPicker
					label="IP"
					items={items}
					placeholder="Search"
					value=""
					onChange={() => {}}
				/>
			</div>
		)),
	);
	const input = page.getByRole("combobox", { name: "IP" });
	await input.click();
	const first = page.getByRole("option", { name: long });
	const next = page.getByRole("option", { name: items[1].name });
	await expect.element(next).toBeVisible();
	const field = input.element().closest("fieldset");
	if (!field) throw Error("Picker control is missing");
	await expect
		.poll(
			() =>
				page
					.getByRole("listbox")
					.element()
					.parentElement?.getBoundingClientRect().width,
		)
		.toBeGreaterThanOrEqual(field.getBoundingClientRect().width);
	await expect
		.poll(() => first.element().getBoundingClientRect().height)
		.toBeGreaterThan(60);
	await expect
		.poll(
			() =>
				next.element().getBoundingClientRect().top -
				first.element().getBoundingClientRect().bottom,
		)
		.toBeGreaterThanOrEqual(-1);
});

test("inline assignment disambiguates character names by IP and returns focus to the selection", async ({
	onTestFinished,
}) => {
	const [id, setId] = createSignal("");
	onTestFinished(
		renderComponent(() => (
			<EntityChoice
				label="Character"
				items={characters}
				placeholder="Filter"
				value={id()}
				onChange={setId}
			/>
		)),
	);
	const trigger = page.getByRole("button", { name: /^Character / });
	await trigger.click();
	const input = page.getByRole("searchbox", { name: "Character" });
	await input.fill("Mira");
	await userEvent.keyboard("{Enter}");
	expect(id()).toBe("");
	await input.fill("Mira Spring");
	await userEvent.keyboard("{Enter}");
	await expect.element(trigger).toHaveFocus();
	await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
	expect(id()).toBe("b");
	await trigger.click();
	await expect.element(input).toHaveValue("");
	await input.fill("Night");
	await userEvent.keyboard("{Escape}");
	await expect.element(trigger).toHaveFocus();
	expect(id()).toBe("b");
	await page.getByRole("button", { name: t("actions.clearSelection") }).click();
	expect(id()).toBe("");
});

test("the preset panel keeps its filter after picking and collapses on narrow screens", async ({
	onTestFinished,
}) => {
	await page.viewport(1280, 840);
	const [id, setId] = createSignal("");
	onTestFinished(
		renderComponent(() => (
			<div class="flex h-96 flex-col">
				<EntityChoice
					panel
					label="Character"
					items={characters}
					placeholder="Filter"
					value={id()}
					onChange={setId}
				/>
			</div>
		)),
	);
	const input = page.getByRole("searchbox", { name: "Character" });
	await input.fill("Mira");
	const choice = page.getByRole("button", { name: /Mira Spring/ });
	await choice.click();
	await expect.element(choice).toHaveAttribute("aria-pressed", "true");
	await expect.element(input).toHaveValue("Mira");
	await input.fill("Night");
	await expect.element(choice).not.toBeInTheDocument();
	await expect
		.element(page.getByRole("status").getByText("Spring", { exact: true }))
		.toBeVisible();
	await page.viewport(390, 844);
	const trigger = page.getByRole("button", { name: /^Character Mira/ });
	await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
	await trigger.click();
	await page.getByRole("button", { name: /Mira Night Sky/ }).click();
	await expect.element(trigger).toHaveFocus();
	expect(id()).toBe("a");
	await page.getByRole("button", { name: t("actions.clearSelection") }).click();
	expect(id()).toBe("");
});
