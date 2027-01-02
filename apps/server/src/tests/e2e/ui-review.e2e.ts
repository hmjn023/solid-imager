import { surfaceOf } from "@e2e-dev/web/engine";
import type { Locator } from "@e2e-dev/core";
import type { WebScreen, WebContext } from "@e2e-dev/web";
import { appendFile, copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "@e2e-dev/web";
import { apiPathPattern } from "./support/api";
import { expect } from "e2e";
import {
	keyboardHeight,
	profileFor,
	reviewDirectory,
	type Scene,
} from "../../../scripts/ui-review-scenes";
import {
	E2E_PRIMARY_FILE_NAME,
	E2E_PRIMARY_MEDIA_ID,
	E2E_SIMILAR_FILE_NAME,
	E2E_SIMILAR_MEDIA_ID,
	longNameFixtures,
	mediaPath,
	sourcePath,
} from "./support/fixture";

// Check the rendered label and both edges of each control, including disabled
// actions which cannot be tested by clicking them.
async function checkButtonLayout(
	screen: WebScreen,
	selector: string,
	labels: string[],
) {
	const problems = await screen.evaluate(
		({ selector, labels }) => {
			const buttons = Array.from(document.querySelectorAll(selector));
			return labels.filter((label) => {
				const button = buttons.find((el) => el.textContent?.trim() === label);
				if (!button || !button.clientWidth || !button.parentElement)
					return true;
				const rect = button.getBoundingClientRect();
				const parent = button.parentElement.getBoundingClientRect();
				return (
					button.scrollWidth > button.clientWidth + 1 ||
					button.scrollHeight > button.clientHeight + 1 ||
					rect.left < Math.max(0, parent.left) - 1 ||
					rect.right > Math.min(innerWidth, parent.right) + 1 ||
					buttons.some((other) => {
						if (button === other) return false;
						const b = other.getBoundingClientRect();
						return (
							b.left < rect.right &&
							b.right > rect.left &&
							b.top < rect.bottom &&
							b.bottom > rect.top
						);
					})
				);
			});
		},
		{ selector, labels },
	);
	expect(problems, selector).toEqual([]);
}

test("capture comparable collection, detail and editing controls", async ({
	screen,
}) => {
	const open = async (path: string) => {
		await screen.navigate(path, { waitUntil: "load" });
		await expect(screen.locator("html")).toHaveAttribute(
			"data-hydrated",
			"true",
		);
	};
	const capture = captureFor(screen);
	const tile = screen.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
	await open(sourcePath());
	await expect(tile).toBeVisible();
	await capture("collection");
	const trigger = screen.locator(
		`[data-media-action-trigger="${E2E_PRIMARY_MEDIA_ID}"]`,
	);
	const checkSecondaryActions = async () => {
		await expect(
			screen.getByRole(
				"button",
				/^(画像生成|生成プリセット|この画像を参照して生成|プリセットに登録)$/,
			),
		).toHaveCount(0);
	};
	const touch = await screen.evaluate(
		() => matchMedia("(pointer: coarse)").matches,
	);
	const fit = screen.getByRole("button", "メイソンリー表示");
	if (touch) await fit.tap();
	else await fit.click();
	await expect(fit).toHaveAttribute("aria-pressed", "true");
	await tile.scrollIntoView();
	if (!touch) await tile.hover();
	await capture("tile");
	const portrait = await screen
		.locator(`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`)
		.boundingBox();
	if (!portrait) throw Error("Missing portrait tile");
	expect(Math.abs(portrait.height - portrait.width * 1.5)).toBeLessThan(1);
	const thumbnailStyle = await screen.evaluate((id) => {
		const image = document.querySelector(`[data-media-id="${id}"] img`);
		if (!image) throw Error("Missing grid thumbnail");
		const { objectFit, scale } = getComputedStyle(image);
		return { objectFit, scale };
	}, E2E_PRIMARY_MEDIA_ID);
	expect(thumbnailStyle).toEqual({ objectFit: "contain", scale: "none" });
	await checkSecondaryActions();
	const menu = await screen.evaluate((id) => {
		const button = document.querySelector(
			`[data-media-action-trigger="${id}"]`,
		);
		if (!button) throw Error("Missing tile menu");
		const { x, y, width, height } = button.getBoundingClientRect();
		return {
			width,
			height,
			opacity: getComputedStyle(button).opacity,
			hit: button.contains(
				document.elementFromPoint(x + width / 2, y + height / 2),
			),
		};
	}, E2E_PRIMARY_MEDIA_ID);
	expect(menu.hit).toBe(true);
	if (touch) {
		expect(menu.opacity).toBe("1");
		expect(menu.width).toBeGreaterThanOrEqual(44);
		expect(menu.height).toBeGreaterThanOrEqual(44);
	}
	if (!touch) await screen.mouse.move(0, 0);
	await trigger.focus();
	await trigger.press("Shift+Tab");
	await screen.keyboard.press("Tab");
	await expect(
		screen.locator(
			`[data-media-action-trigger="${E2E_PRIMARY_MEDIA_ID}"]:focus-visible`,
		),
	).toHaveCount(1);
	await capture("focus");
	await checkSecondaryActions();
	if (touch) await trigger.tap();
	else await trigger.click();
	const register = screen.getByRole("menuitem", "プリセットに登録");
	const generate = screen.getByRole(
		"menuitem",
		/生成プリセット|この画像を参照して生成/,
	);
	await expect(generate).toHaveCount(0);
	await expect(screen.getByRole("menuitem", "プリセットに登録")).toBeVisible();
	await capture("tileMenu");
	await screen.keyboard.press("Escape");
	await expect(register).toBeHidden();
	await open("/search");
	await expect(tile).toBeVisible();
	if (!touch) await tile.hover();
	await capture("search");
	await checkSecondaryActions();
	const bulk = screen.getByRole("button", { name: "複数選択", exact: true });
	if (touch) await bulk.tap();
	else await bulk.click();
	await expect(screen.getByText("0件選択中")).toBeVisible();
	if (!touch) await tile.hover();
	await capture("bulk");
	await checkSecondaryActions();
	await open(mediaPath());
	await expect(
		screen.locator(`img.object-contain[alt="${E2E_PRIMARY_FILE_NAME}"]`),
	).toBeVisible();
	await capture("detail");
	await checkSecondaryActions();
	const more = screen.getByRole("button", {
		name: "その他の操作",
		exact: true,
	});
	if (touch) await more.tap();
	else await more.click();
	await expect(generate).toHaveCount(0);
	await expect(register).toBeVisible();
	await capture("detailMenu");
	await screen.keyboard.press("Escape");
	await expect(register).toBeHidden();
	await screen
		.getByRole("heading", { name: "タグ", exact: true })
		.scrollIntoView();
	await capture("inspector");

	const edit = async (name: string, parent: string) => {
		const section = screen.locator(parent, {
			within: screen.getByRole("heading", { name, exact: true }),
		});
		await section.getByRole("button", { name: "編集", exact: true }).click();
	};
	await edit("関連付け", "xpath=..");
	const relations = screen.getByRole("dialog", "関連付けを編集");
	await expect(relations.getByRole("searchbox", "IPを検索")).toBeVisible();
	await capture("relations");
	await checkButtonLayout(screen, '[data-slot="dialog-footer"] > button', [
		"キャンセル",
		"変更を保存",
	]);
	const cancel = relations.getByRole("button", "キャンセル");
	await expect(cancel).toBeInViewport({ ratio: 1 });
	await expect(relations.getByRole("button", "変更を保存")).toBeInViewport({
		ratio: 1,
	});
	if (touch) await cancel.tap();
	else await cancel.click();
	await expect(relations).toBeHidden();
	await edit("タグ", "xpath=../..");
	const tags = screen.getByRole("dialog", "タグを割り当てる");
	await expect(tags.getByRole("combobox", "タグ名")).toBeVisible();
	await capture("tags");
	await tags.getByRole("button", "閉じる").click();
	await expect(tags).toBeHidden();
	await screen.getByRole("button", "生成情報").click();
	await expect(screen.getByRole("button", "生成条件をコピー")).toBeVisible();
	await expect(screen.getByRole("button", /再生成/)).toHaveCount(0);
	await expect(screen.getByText("画像の埋め込み情報")).toBeVisible();
	const centered = await screen.evaluate(() => {
		const heading = Array.from(document.querySelectorAll("main h4")).find(
			(element) => element.textContent === "保存した生成記録",
		);
		if (!heading) return false;
		// Scroll only the inspector. Centering all ancestors also moves the application shell.
		for (
			let parent = heading.parentElement;
			parent;
			parent = parent.parentElement
		) {
			if (
				parent.scrollHeight <= parent.clientHeight ||
				!["auto", "scroll"].includes(getComputedStyle(parent).overflowY)
			)
				continue;
			parent.scrollTop +=
				heading.getBoundingClientRect().top -
				parent.getBoundingClientRect().top -
				96;
			return true;
		}
		return heading.getBoundingClientRect().bottom < innerHeight;
	});
	expect(centered).toBe(true);
	await capture("record");
	await more.click();
	await register.click();
	const drawer = screen.getByRole("dialog", "プリセットに登録");
	await expect(drawer).toBeVisible();
	await expect(drawer.getByRole("textbox", "プリセット名")).toHaveValue(
		E2E_PRIMARY_FILE_NAME,
	);
	await capture("register");
	await screen.keyboard.press("Escape");
	await expect(drawer).toBeHidden();
	const coat = screen.getByRole("button", { name: "Blue coat", exact: true });
	await expect(coat).toBeVisible();
	await capture("presets");
	const kinds = [
		"すべての種別",
		"キャラクター",
		"衣装",
		"画風",
		"背景",
		"構図",
	];
	await checkButtonLayout(screen, "fieldset button[aria-pressed]", kinds);
	for (const kind of [...kinds.slice(1), kinds[0]]) {
		const choice = screen.getByRole("button", { name: kind, exact: true });
		if (touch) await choice.tap();
		else await choice.click();
		await expect(choice).toHaveAttribute("aria-pressed", "true");
		if (kind === "衣装" || kind === "すべての種別")
			await expect(coat).toBeVisible();
		else await expect(coat).toBeHidden();
	}
	const coatMenu = screen.getByRole("button", "Blue coat の操作");
	const menuVisible = () =>
		screen.evaluate(() => {
			const trigger = document.querySelector('[aria-label="Blue coat の操作"]');
			return trigger && trigger.checkVisibility({ checkOpacity: true });
		});
	if (!touch) {
		await screen.mouse.move(0, 0);
		await expect.poll(menuVisible).toBe(false);
		await coat.hover();
	}
	await expect.poll(menuVisible).toBe(true);
	if (touch) await coatMenu.tap();
	else await coatMenu.click();
	await expect(screen.getByRole("menuitem", "この設定で生成")).toHaveCount(0);
	await expect(screen.getByRole("menuitem", "複製")).toBeVisible();
	await capture("presetMenu");
	await screen.keyboard.press("Escape");
	await coat.click();
	await expect(screen.getByRole("dialog", "プリセットを編集")).toBeVisible();
	await capture("drawer");
});

function captureFor(screen: WebScreen) {
	return async (scene: Scene) => {
		const { width, fontSize, touch } = await screen.evaluate(async () => {
			await document.fonts.ready;
			await new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
			);
			return {
				width: innerWidth,
				fontSize: getComputedStyle(document.documentElement).fontSize,
				touch: matchMedia("(pointer: coarse)").matches,
			};
		});
		const profile = profileFor(width);
		if (profile) {
			const layout = await screen.evaluate(() => {
				const items = document.querySelectorAll("button, input, [role=tab]");
				const controls = Array.from(items).flatMap((el) => {
					const { x, y, width, height } = el.getBoundingClientRect();
					if (!width || !height || y >= innerHeight || y + height <= 0)
						return [];
					return [
						{
							name: el.getAttribute("aria-label") ?? el.textContent?.trim(),
							x,
							y,
							width,
							height,
							opacity: getComputedStyle(el).opacity,
						},
					];
				});
				return {
					controls,
					overflow: document.documentElement.scrollWidth - innerWidth,
				};
			});
			await writeFile(
				join(reviewDirectory(), `${width}-${scene}-layout.json`),
				JSON.stringify({ fontSize, touch, ...layout }, null, 2),
			);
			expect(fontSize).toBe(profile.fontSize + "px");
			expect(touch).toBe(true);
		}
		await copyFile(
			await screen.screenshot(scene),
			join(reviewDirectory(), `${width}-${scene}.png`),
		);
	};
}

// Record layout findings without interrupting subsequent captures.
// Functional checks (including real taps and persistence) still fail immediately.
async function layoutIssue(width: number, issue: string) {
	await appendFile(
		join(reviewDirectory(), "layout-issues.jsonl"),
		JSON.stringify({ width, issue }) + "\n",
	);
}

async function checkFit(screen: WebScreen, target: Locator, label: string) {
	const width = await screen.evaluate(() => innerWidth);
	if ((profileFor(width)?.fontSize ?? 16) > 16) {
		await expect(target).toBeVisible();
		try {
			await expect(target).toBeInViewport({ ratio: 1, timeout: 500 });
		} catch (error) {
			if (!String(error).includes("expect.toBeInViewport failed")) throw error;
			await layoutIssue(width, label + " " + String(error));
		}
		return;
	}
	await expect(target).toBeInViewport({ ratio: 1 });
}

const pendingSaveText = "入力中のタグも保存します";

// Desktop Chromium has no OS keyboard. Exercise both occlusion and a layout resize
// after focus, without scrolling either control into view for the screenshot.
async function reviewKeyboard(
	screen: WebScreen,
	context: WebContext,
	kind: "filter" | "tag" | "enTag",
) {
	const size = await screen.evaluate(() => ({
		width: innerWidth,
		height: innerHeight,
	}));
	const keyboard = keyboardHeight(size.width);
	if (!keyboard && kind !== "enTag") return;
	const capture = captureFor(screen);
	const visible = size.height - keyboard;
	const obscured: string[] = [];
	const inspect = async (scene: Scene) => {
		await capture(scene);
		const metrics = await screen.evaluate(
			(label) => {
				const input = document.activeElement;
				if (!(input instanceof HTMLInputElement))
					throw Error("Input lost focus");
				const dialog = input.closest('[role="dialog"],dialog');
				const button = (name: string) => {
					const found = Array.from(
						dialog?.querySelectorAll("button") ?? [],
					).find((el) => el.textContent?.trim() === name);
					if (!found) throw Error("Missing keyboard action " + name);
					return found;
				};
				const action = button(label);
				const candidate = dialog?.querySelector('[role="option"]');
				const isTag = label !== "適用";
				if (isTag && !candidate) throw Error("Missing tag candidate");
				const hint = document.getElementById(
					action.getAttribute("aria-describedby") ?? "",
				);
				if (isTag && !hint) throw Error("Missing pending tag hint");
				const measure = (element: Element) => {
					const { top, bottom, left, right } = element.getBoundingClientRect();
					const x = (left + right) / 2;
					const hit = (y: number) =>
						element.contains(document.elementFromPoint(x, y));
					return {
						top,
						bottom,
						centerReachable: hit((top + bottom) / 2),
						fullyVisible:
							left >= 0 &&
							right <= innerWidth &&
							element.scrollWidth <= element.clientWidth + 1 &&
							element.scrollHeight <= element.clientHeight + 1 &&
							hit(top + 1) &&
							hit((top + bottom) / 2) &&
							hit(bottom - 1),
					};
				};
				return {
					height: innerHeight,
					input: measure(input),
					action: measure(action),
					add: isTag
						? measure(button(label === "Save" ? "Add" : "追加"))
						: null,
					cancel: isTag
						? measure(button(label === "Save" ? "Cancel" : "キャンセル"))
						: null,
					candidate: candidate ? measure(candidate) : null,
					hint: hint ? measure(hint) : null,
				};
			},
			kind === "filter" ? "適用" : kind === "enTag" ? "Save" : "保存",
		);
		await writeFile(
			join(reviewDirectory(), `${size.width}-${scene}.json`),
			JSON.stringify(metrics, null, 2),
		);
		for (const key of [
			"input",
			"candidate",
			"action",
			"hint",
			"add",
			"cancel",
		] as const) {
			if (metrics[key]?.fullyVisible === false)
				obscured.push(`${scene}.${key}`);
		}
		return metrics;
	};
	if (kind === "enTag") await inspect("enTagDraft");
	if (!keyboard) {
		expect(obscured).toEqual([]);
		return;
	}
	try {
		await screen.evaluate((height) => {
			const mask = document.createElement("div");
			// Use the top layer above the filter popover, inside any modal's inert boundary.
			mask.popover = "manual";
			mask.id = "review-keyboard";
			mask.setAttribute("aria-hidden", "true");
			mask.style.cssText = `position:fixed;inset:auto 0 0;height:${height}px;width:100%;padding:0;margin:0;border:0;display:grid;place-items:center;background:#29313a;color:white;font:14px sans-serif;pointer-events:auto`;
			mask.textContent = `ソフトキーボード想定領域（${height}px）`;
			const owner = document.activeElement?.closest('dialog,[role="dialog"]');
			if (!owner) throw Error("Missing dialog for keyboard");
			owner.append(mask);
			mask.showPopover();
			const viewport = window.visualViewport;
			if (!viewport || Object.hasOwn(viewport, "height"))
				throw Error("Expected native VisualViewport");
			Object.defineProperty(viewport, "height", {
				configurable: true,
				value: innerHeight - height,
			});
			viewport.dispatchEvent(new Event("resize"));
			if (
				![
					innerHeight - height + 1,
					innerHeight - height / 2,
					innerHeight - 2,
				].every((y) => document.elementFromPoint(innerWidth / 2, y) === mask)
			)
				throw Error("Keyboard mask obscured");
			return true;
		}, keyboard);
		await inspect(`${kind}Overlay`);
	} finally {
		await screen.evaluate(() => {
			document.getElementById("review-keyboard")?.remove();
			const viewport = window.visualViewport;
			if (viewport) {
				Reflect.deleteProperty(viewport, "height");
				viewport.dispatchEvent(new Event("resize"));
			}
			return true;
		});
	}
	try {
		await context.setViewport({ width: size.width, height: visible });
		const metrics = await inspect(`${kind}Resize`);
		expect(metrics.height).toBe(visible);
	} finally {
		await context.setViewport(size);
	}
	expect(obscured, "Keyboard obstructed controls").toEqual([]);
}

async function checkSearchActions(screen: WebScreen) {
	const width = await screen.evaluate(() => innerWidth);
	if (width >= 640) return;
	await checkActionRow(
		screen,
		[
			/^検索フィルター、/,
			/^並び替え、/,
			"グリッド表示",
			"メイソンリー表示",
			"リスト表示",
			"複数選択",
		],
		true,
	);
}

async function checkDetailHeader(
	screen: WebScreen,
	locale: "ja" | "en",
	{ activate = false, longName = false } = {},
) {
	if (await screen.evaluate(() => innerWidth >= 640)) return;
	const names =
		locale === "ja"
			? ["一覧に戻る", "前のメディア", "次のメディア", "編集欄へ"]
			: ["Back to list", "Previous media", "Next media", "Edit details"];
	await checkActionRow(screen, names);
	const labels =
		locale === "ja"
			? ["タグを抽出", "類似検索"]
			: ["Extract tags", "Find similar"];
	const clipped = await screen.evaluate(
		(names) =>
			names.filter((name) => {
				const label = Array.from(
					document.querySelectorAll("header button span"),
				).find((el) => el.textContent === name);
				return (
					!label ||
					!label.clientWidth ||
					label.scrollWidth > label.clientWidth + 1 ||
					label.scrollHeight > label.clientHeight + 1
				);
			}),
		labels,
	);
	expect(clipped).toEqual([]);
	const titleSize = await screen.evaluate(() => {
		const title = document.querySelector("header [data-file-name]");
		if (!title) throw Error("Missing media filename");
		return {
			width: title.clientWidth,
			clipped: title.scrollWidth > title.clientWidth,
		};
	});
	expect(titleSize.width).toBeGreaterThanOrEqual(80);
	if (longName || !profileFor(await screen.evaluate(() => innerWidth)))
		expect(titleSize.clipped).toBe(longName);
	const link = screen.locator('button[aria-controls="media-detail-metadata"]');
	await expect(link).toHaveAttribute(
		"title",
		locale === "ja" ? "編集欄へ" : "Edit details",
	);
	if (activate) {
		await link.tap();
		await expect(screen.locator("#media-detail-metadata")).toBeFocused();
	}
}

async function checkActionRow(
	screen: WebScreen,
	names: (string | RegExp)[],
	allowWrap = false,
) {
	const enlarged =
		allowWrap && profileFor(await screen.evaluate(() => innerWidth));
	let center: number | undefined;
	let right = 0;
	for (const name of names) {
		const action = screen.getByRole("button", {
			name,
			exact: typeof name === "string",
		});
		await expect(action).toBeInViewport({ ratio: 1 });
		const box = await action.boundingBox();
		if (!box) throw Error("Missing toolbar action " + name);
		if (enlarged && center !== undefined && box.y >= center + 22) {
			center = undefined;
			right = 0;
		}
		center ??= box.y + box.height / 2;
		expect(
			Math.abs(box.y + box.height / 2 - center),
			String(name),
		).toBeLessThanOrEqual(1);
		expect(box.width).toBeGreaterThanOrEqual(44);
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.x).toBeGreaterThanOrEqual(right);
		right = box.x + box.width;
	}
}

test("find an image, edit a tag and return to the same filtered results", async ({
	context,
	screen,
}) => {
	const capture = captureFor(screen);
	await screen.navigate("/search", { waitUntil: "load" });
	await expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	const search = screen.getByRole("combobox", {
		name: "メディアを検索",
		exact: true,
	});
	const file = E2E_PRIMARY_FILE_NAME;
	const result = screen.getByRole("link", { name: new RegExp(file) });
	await expect(search).toBeVisible();
	await expect(result).toBeVisible();
	await capture("find");
	await checkSearchActions(screen);
	const token = screen.getByRole("button", {
		name: `name:${file}を解除`,
		exact: true,
	});
	const touch = await screen.evaluate(
		() => matchMedia("(pointer: coarse)").matches,
	);
	const filter = screen.locator("[data-search-filters]");
	const otherResult = screen.locator(
		`[data-media-id="${E2E_SIMILAR_MEDIA_ID}"]`,
	);
	await expect(otherResult).toBeVisible();
	const empty = "検索フィルター、0件の条件";
	await expect(filter).toHaveAttribute("aria-label", empty);
	if (await screen.evaluate(() => innerWidth === 320)) {
		await expect(screen.locator("[data-search-filters] svg")).toBeVisible();
		await expect(filter.getByText("フィルター", { exact: true })).toBeHidden();
	}
	if (touch) await filter.tap();
	else await filter.click();
	const filters = screen.getByRole("dialog", "検索フィルター");
	const filename = filters.getByRole("textbox", "ファイル名検索");
	const apply = filters.getByRole("button", { name: "適用", exact: true });
	const savePreset = filters.getByRole("button", {
		name: "プリセットに保存",
		exact: true,
	});
	const presets = filters.getByText("検索プリセット", { exact: true });

	const extra = profileFor(await screen.evaluate(() => innerWidth));
	await capture("filterOpen");
	const collapsed = await screen.evaluate(
		() =>
			!document.querySelector("[data-save-preset]")?.closest("details")?.open,
	);
	expect(
		await screen.evaluate(() => {
			const apply = document.querySelector("[data-apply-search]");
			const dialog = apply?.closest('dialog,[role="dialog"]');
			const input = dialog?.querySelector(
				'input[placeholder="ファイル名を入力..."]',
			);
			if (!input || !apply) return false;
			const { top, bottom, left, right } = input.getBoundingClientRect();
			return (
				bottom <= apply.getBoundingClientRect().top &&
				[top + 1, bottom - 1].every(
					(y) => document.elementFromPoint((left + right) / 2, y) === input,
				)
			);
		}),
	).toBe(true);
	await expect(filename).toBeInViewport({ ratio: 1 });
	await expect(apply).toBeInViewport({ ratio: 1 });
	if (collapsed) {
		await expect(presets).toBeInViewport({ ratio: 1 });
		await expect(savePreset).toBeHidden();
	}
	if (touch) await filename.tap();
	await filename.fill(file);
	await expect(filename).toBeInViewport({ ratio: 1 });
	await capture("filterDraft");
	await reviewKeyboard(screen, context, "filter");
	await expect(filename).toHaveValue(file);
	if (collapsed) await presets.tap();
	if (extra) await savePreset.scrollIntoView();
	await checkButtonLayout(screen, "div:has(> [data-save-preset]) > button", [
		"読込",
		"プリセットに保存",
	]);
	await expect(savePreset).toBeInViewport({ ratio: 1 });
	await expect(apply).toBeInViewport({ ratio: 1 });
	await capture("filterPresets");
	if (collapsed) {
		await presets.tap();
		await expect(savePreset).toBeHidden();
		await expect(filename).toHaveValue(file);
	}
	if (touch) await apply.tap();
	else await apply.click();
	await expect(filters).toBeHidden();
	await expect(filter).toHaveAttribute(
		"aria-label",
		"検索フィルター、1件の条件",
	);
	await expect(token).toBeInViewport({ ratio: 1 });
	await expect(result).toBeVisible();
	await checkSearchActions(screen);
	await expect(otherResult).toBeHidden();
	await capture("filterApplied");
	if (touch) await token.tap();
	else await token.click();
	await expect(token).toBeHidden();
	await expect(filter).toHaveAttribute("aria-label", empty);
	await expect(otherResult).toBeVisible();
	await capture("filterCleared");
	await search.fill(file);
	await search.press("Enter");
	await expect(screen).toHaveURL(/\/search\?search=[0-9a-f-]{36}$/);
	const filtered = await screen.url();
	await expect(token).toBeVisible();
	await expect(result).toBeVisible();
	await capture("matches");
	await checkSearchActions(screen);
	const checkFilename = async () => {
		const label = await screen.evaluate(() => {
			const chip = document.querySelector('[data-slot="search-token-chip"]');
			if (!chip) throw Error("Missing filename filter");
			return {
				text: chip.textContent,
				clipped: Array.from(chip.querySelectorAll("span")).some(
					(node) => node.scrollWidth > node.clientWidth + 1,
				),
			};
		});
		expect(label.text).toBe(`name:${file}`);
		expect(label.clipped).toBe(false);
	};
	await checkFilename();
	await result.click();
	await expect(screen).toHaveURL(
		new RegExp(`${mediaPath(E2E_PRIMARY_MEDIA_ID)}/?$`),
	);
	await expect(
		screen.getByRole("heading", { name: file, exact: true }),
	).toBeVisible();
	const tags = screen.locator("xpath=../..", {
		within: screen.getByRole("heading", { name: "タグ", exact: true }),
	});
	const edit = tags.getByRole("button", { name: "編集", exact: true });
	await expect(edit).toBeVisible();
	await capture("opened");
	await checkDetailHeader(screen, "ja");
	if (profileFor(await screen.evaluate(() => innerWidth)))
		await edit.scrollIntoView();
	await expect(edit).toBeInViewport({ ratio: 1 });
	await edit.focus();
	await expect(edit).toBeFocused();
	await capture("tagSection");
	await edit.click();
	const dialog = screen.getByRole("dialog", "タグを割り当てる");
	const input = dialog.getByRole("combobox", "タグ名");
	await expect(input).toBeVisible();
	await capture("editTag");
	await input.fill("journey");
	await input.press("Enter");
	await expect(
		dialog.getByRole("button", "「journey」の割り当てを外す"),
	).toBeVisible();
	await capture("draftTag");
	await dialog.getByRole("button", { name: "保存", exact: true }).click();
	await expect(dialog).toBeHidden();
	const badge = tags.getByText("journey", { exact: true });
	await expect(badge).toBeVisible();
	await badge.scrollIntoView();
	await capture("savedTag");
	await screen.back();
	await expect(screen).toHaveURL(filtered);
	await expect(token).toBeVisible();
	await expect(result).toBeVisible();
	await capture("returned");
	await checkSearchActions(screen);
	await checkFilename();
	// Reopen through the result and verify persistence before restoring the fixture.
	await result.click();
	await screen.reload();
	await expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	await expect(badge).toBeVisible();
	await edit.click();
	await dialog.getByRole("button", "「journey」の割り当てを外す").click();
	await dialog.getByRole("button", { name: "保存", exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(badge).toBeHidden();
});

test("edit tags without scrolling past a long description", async ({
	context,
	screen,
}) => {
	const capture = captureFor(screen);
	await screen.navigate(mediaPath(E2E_SIMILAR_MEDIA_ID), { waitUntil: "load" });
	await expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	await expect(
		screen.getByRole("heading", { name: E2E_SIMILAR_FILE_NAME, exact: true }),
	).toBeVisible();
	const description = screen.locator("[data-media-description]");
	await expect(description).toContainText("撮影メモ 24");
	const edit = screen.locator("[data-edit-tags]");
	await expect(edit).toBeEnabled();
	await capture("longOpened");
	await checkDetailHeader(screen, "ja");
	// Verify the initial frame before an action can scroll the trigger into view.
	if (profileFor(await screen.evaluate(() => innerWidth)))
		await edit.scrollIntoView();
	await expect(edit).toBeInViewport({ ratio: 1 });
	expect(
		await screen.evaluate(() => {
			const button = document.querySelector("[data-edit-tags]");
			const text = document.querySelector("[data-media-description]");
			if (!button || !text || text.scrollHeight <= innerHeight) return false;
			const rect = button.getBoundingClientRect();
			return button.contains(
				document.elementFromPoint(
					rect.left + rect.width / 2,
					rect.top + rect.height / 2,
				),
			);
		}),
	).toBe(true);
	const touch = await screen.evaluate(
		() => matchMedia("(pointer: coarse)").matches,
	);
	if (touch) await edit.tap();
	else await edit.click();
	const dialog = screen.getByRole("dialog", "タグを割り当てる");
	const input = dialog.getByRole("combobox", "タグ名");
	await expect(input).toBeInViewport({ ratio: 1 });
	if (touch) await input.tap();
	await input.fill("landscape");
	await expect(dialog.getByText(pendingSaveText)).toBeVisible();
	await reviewKeyboard(screen, context, "tag");
	await expect(input).toHaveValue("landscape");
	await input.press("Enter");
	const remove = dialog.getByRole("button", "「landscape」の割り当てを外す");
	await expect(remove).toBeVisible();
	const save = dialog.getByRole("button", { name: "保存", exact: true });
	await expect(save).toBeInViewport({ ratio: 1 });
	await capture("longDraft");
	if (touch) await save.tap();
	else await save.click();
	await expect(dialog).toBeHidden();
	const badge = screen.getByText("landscape", { exact: true });
	if (profileFor(await screen.evaluate(() => innerWidth)))
		await badge.scrollIntoView();
	await expect(badge).toBeInViewport({ ratio: 1 });
	await capture("longSaved");
	await checkDetailHeader(screen, "ja", { activate: true });
	await screen.reload();
	await expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	await expect(badge).toBeVisible();
	await expect(description).toContainText("撮影メモ 24");
	await edit.click();
	await remove.click();
	await save.click();
	await expect(dialog).toBeHidden();
	await expect(badge).toBeHidden();
});

function japaneseComposer(screen: WebScreen, context: WebContext) {
	const word = "桜";
	// Chromium supplies composition and input events. Only the two Enter variants
	// are synthesized, since a headless browser has no OS IME candidate window.
	return async (
		input: Locator,
		verifyDraft: (composing: boolean) => Promise<void>,
		actImmediately?: () => Promise<void>,
	) => {
		const session = surfaceOf(context)?.page();
		if (!session) throw Error("Missing Chromium session");
		await input.focus();
		await expect(input).toBeFocused();
		await screen.evaluate(() => {
			const target = document.activeElement;
			if (!(target instanceof HTMLInputElement))
				throw Error("Expected an IME input");
			for (const type of ["compositionstart", "compositionend"]) {
				target.addEventListener(
					type,
					() => {
						target.dataset.imePhase = type;
					},
					{ once: true },
				);
			}
			return true;
		});
		for (const text of ["さくら", word]) {
			await session.send("Input.imeSetComposition", {
				text,
				selectionStart: text.length,
				selectionEnd: text.length,
			});
		}
		await expect(input).toHaveValue(word);
		for (const composing of [true, false]) {
			if (!composing) await session.send("Input.insertText", { text: word });
			const phase = await screen.evaluate((active) => {
				const target = document.activeElement;
				if (!(target instanceof HTMLInputElement))
					throw Error("IME input lost focus");
				const event = new KeyboardEvent("keydown", {
					key: "Enter",
					code: "Enter",
					bubbles: true,
					cancelable: true,
					isComposing: active,
					// oxlint-disable-next-line typescript/no-deprecated -- Simulate the legacy IME confirmation event after compositionend.
					keyCode: active ? 13 : 229,
				});
				target.dispatchEvent(event);
				return target.dataset.imePhase ?? "";
			}, composing);
			expect(phase).toBe(composing ? "compositionstart" : "compositionend");
			if (!composing && actImmediately) return actImmediately();
			await expect(input).toHaveValue(word);
			await expect(input).toBeFocused();
			await verifyDraft(composing);
		}
	};
}

test("Japanese IME Enter keeps search and tag drafts until explicit confirmation", async ({
	screen,
	context,
}) => {
	const capture = captureFor(screen);
	const open = async (path: string) => {
		await screen.navigate(path, { waitUntil: "load" });
		await expect(screen.locator("html")).toHaveAttribute(
			"data-hydrated",
			"true",
		);
	};
	const compose = japaneseComposer(screen, context);
	await open("/search");
	const search = screen.getByRole("combobox", {
		name: "メディアを検索",
		exact: true,
	});
	const chip = screen.getByRole("button", {
		name: "name:桜を解除",
		exact: true,
	});
	const result = screen.getByRole("link", {
		name: new RegExp(E2E_PRIMARY_FILE_NAME),
	});
	await expect(result).toBeVisible();
	// A background snapshot can add an ID to the URL before the first user search.
	const filter = screen.locator("[data-search-filters]");
	const verifyUnfiltered = async () => {
		await expect(filter).toHaveAttribute(
			"aria-label",
			"検索フィルター、0件の条件",
		);
		await expect(chip).toHaveCount(0);
		await expect(result).toBeVisible();
	};
	await compose(search, verifyUnfiltered);
	await capture("imeSearch");
	await search.press("Enter");
	await expect(chip).toBeVisible();
	await expect(result).toBeHidden();
	await capture("imeSearched");

	await chip.click();
	await verifyUnfiltered();
	await filter.click();
	const filters = screen.getByRole("dialog", "検索フィルター");
	const filename = filters.getByRole("textbox", "ファイル名検索");
	await compose(filename, async (composing) => {
		await expect(filters).toBeVisible();
		if (composing) await verifyUnfiltered();
	});
	await capture("imeFilename");
	// The completed filename is debounced. Wait for the results to settle
	// before tapping Apply so a layout change cannot interrupt the click.
	await expect(filter).toHaveAttribute(
		"aria-label",
		"検索フィルター、1件の条件",
	);
	await expect(result).toBeHidden();
	await filters.getByRole("button", { name: "適用", exact: true }).click();
	await expect(filters).toBeHidden();
	await expect(chip).toBeVisible();
	await expect(result).toBeHidden();
	await capture("imeApplied");

	// Capture before compositionend: no screenshot, assertion poll or debounce
	// wait may separate conversion from the first and only press of Apply.
	const apply = filters.getByRole("button", { name: "適用", exact: true });
	const touch = await screen.evaluate(
		() => matchMedia("(pointer: coarse)").matches,
	);
	for (let attempt = 0; attempt < 3; attempt++) {
		await chip.click();
		await verifyUnfiltered();
		await filter.click();
		await compose(
			filename,
			async () => {
				await verifyUnfiltered();
				if (attempt === 0) await capture("imeQuickFilename");
				await screen.evaluate(() => {
					const trigger = document.querySelector<HTMLElement>(
						"[data-search-filters]",
					);
					if (!trigger) throw Error("Missing search filters");
					delete trigger.dataset.beforeApply;
					document.addEventListener(
						"pointerdown",
						() => {
							trigger.dataset.beforeApply =
								trigger.getAttribute("aria-label") ?? "";
						},
						{ once: true, capture: true },
					);
					return true;
				});
			},
			() => (touch ? apply.tap() : apply.click()),
		);
		await expect(filters).toBeHidden();
		await expect(filter).toHaveAttribute(
			"data-before-apply",
			"検索フィルター、0件の条件",
		);
		await expect(chip).toHaveCount(1);
		await expect(chip).toBeVisible();
		await expect(result).toBeHidden();
		if (attempt === 0) await capture("imeQuickApplied");
	}

	await open(mediaPath(E2E_SIMILAR_MEDIA_ID));
	await screen.locator("[data-edit-tags]").click();
	const dialog = screen.getByRole("dialog", "タグを割り当てる");
	const tag = dialog.getByRole("combobox", "タグ名");
	const assigned = dialog.getByRole("button", "「桜」の割り当てを外す");
	await compose(tag, async () => {
		await expect(assigned).toHaveCount(0);
		await expect(dialog).toBeVisible();
	});
	const hint = dialog.getByText(pendingSaveText, { exact: true });
	await expect(hint).toBeInViewport({ ratio: 1 });
	await expect(
		dialog.getByRole("button", { name: "保存", exact: true }),
	).toBeInViewport({ ratio: 1 });
	await capture("imeTag");
	await tag.press("Enter");
	await expect(assigned).toHaveCount(1);
	await expect(tag).toHaveValue("");
	await expect(hint).toHaveCount(0);
	await capture("imeAdded");
	for (const value of ["桜", "   "]) {
		await tag.fill(value);
		await expect(tag).toHaveValue(value);
		await expect(hint).toHaveCount(0);
	}
});

test("Japanese IME immediately adds and saves or saves the pending tag exactly once", async ({
	screen,
	context,
}) => {
	const capture = captureFor(screen);
	const compose = japaneseComposer(screen, context);
	await screen.navigate(mediaPath(E2E_SIMILAR_MEDIA_ID), { waitUntil: "load" });
	const hydrated = () =>
		expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	await hydrated();
	const touch = await screen.evaluate(
		() => matchMedia("(pointer: coarse)").matches,
	);
	const press = (button: Locator) => (touch ? button.tap() : button.click());
	const edit = screen.locator("[data-edit-tags]");
	const dialog = screen.getByRole("dialog", "タグを割り当てる");
	const tag = dialog.getByRole("combobox", "タグ名");
	const add = dialog.getByRole("button", { name: "追加", exact: true });
	const save = dialog.getByRole("button", { name: "保存", exact: true });
	const assigned = (name: string) =>
		dialog.getByRole("button", `「${name}」の割り当てを外す`);
	const original = screen.getByText("風景", { exact: true });
	const added = screen.getByText("桜", { exact: true });
	// Give each attempt an existing assignment that must survive saving.
	await press(edit);
	await tag.fill("風景");
	await tag.press("Enter");
	await expect(assigned("風景")).toBeVisible();
	await press(save);
	await expect(dialog).toBeHidden();
	await expect(original).toBeVisible();

	await using updates = await context.trackRequests(
		apiPathPattern("media/updatePositiveTags"),
	);
	for (const withAdd of [true, false]) {
		for (let attempt = 0; attempt < 3; attempt++) {
			await press(edit);
			await expect(assigned("風景")).toHaveCount(1);
			await expect(assigned("桜")).toHaveCount(0);
			updates.clear();
			await compose(
				tag,
				async () => {
					await expect(assigned("桜")).toHaveCount(0);
					if (attempt === 0) {
						await expect(dialog.getByText(pendingSaveText)).toBeInViewport({
							ratio: 1,
						});
						await capture(withAdd ? "imeTagQuickAdd" : "imeTagDirect");
					}
					// Save also accepts a pending name. Observe the state at pointerdown
					// so a missed Add cannot silently pass as a successful direct save.
					await screen.evaluate(() => {
						const input = document.querySelector<HTMLInputElement>(
							"[data-tag-editor] input[name=tag]",
						);
						const button = document.querySelector("[data-entity-save]");
						if (!input || !button) throw Error("Missing tag controls");
						const root = document.documentElement;
						delete root.dataset.beforeTagSave;
						button.addEventListener(
							"pointerdown",
							() => {
								const count = document.querySelectorAll(
									'[aria-label="「桜」の割り当てを外す"]',
								).length;
								root.dataset.beforeTagSave = JSON.stringify([
									input.value,
									count,
								]);
							},
							{ once: true },
						);
						return true;
					});
				},
				async () => {
					if (withAdd) await press(add);
					await press(save);
				},
			);
			await expect(dialog).toBeHidden();
			expect(
				await screen.evaluate(
					() => document.documentElement.dataset.beforeTagSave ?? "",
				),
			).toBe(JSON.stringify(withAdd ? ["", 1] : ["桜", 0]));
			await expect(added).toBeVisible();
			await expect(original).toBeVisible();
			await screen.reload();
			await hydrated();
			await expect(added).toHaveCount(1);
			await expect(original).toHaveCount(1);
			await expect(added).toBeVisible();
			await expect(original).toBeVisible();
			expect(updates.count).toBe(1);
			const update = updates.first();
			expect(update?.method).toBe("PATCH");
			expect(JSON.parse(update?.postData ?? "null")).toMatchObject({
				mediaId: E2E_SIMILAR_MEDIA_ID,
				entries: [
					{ name: "風景", fromDictionary: false },
					{ name: "桜", fromDictionary: false },
				],
			});
			if (attempt === 0) {
				await added.scrollIntoView();
				await capture(withAdd ? "imeTagQuickSaved" : "imeTagDirectSaved");
			}
			// Reopen after reload to verify both assignments and reset the fixture.
			await press(edit);
			await expect(assigned("風景")).toHaveCount(1);
			await expect(assigned("桜")).toHaveCount(1);
			await press(assigned("桜"));
			if (!withAdd && attempt === 2) await press(assigned("風景"));
			await press(save);
			await expect(dialog).toBeHidden();
			await expect(added).toBeHidden();
		}
	}
	await expect(original).toBeHidden();
});

async function switchToEnglish(screen: WebScreen) {
	await screen.evaluate(() => {
		localStorage.setItem("solid-imager.locale", "en");
		document.cookie = "solid-imager.locale=en; Path=/; SameSite=Lax";
		return true;
	});
	await screen.reload();
}

test("English pending tag guidance and controls stay visible through keyboard changes", async ({
	screen,
	context,
}) => {
	const capture = captureFor(screen);
	await screen.navigate(mediaPath(E2E_SIMILAR_MEDIA_ID), { waitUntil: "load" });
	await switchToEnglish(screen);
	const root = screen.locator("html");
	await expect(root).toHaveAttribute("data-hydrated", "true");
	await expect(root).toHaveAttribute("lang", "en");
	await expect(
		screen.getByRole("heading", { name: E2E_SIMILAR_FILE_NAME, exact: true }),
	).toBeVisible();
	await capture("enOpened");
	await checkDetailHeader(screen, "en");
	const edit = screen.locator("[data-edit-tags]");
	const dialog = screen.getByRole("dialog", "Assign tags");
	const input = dialog.getByRole("combobox", "Tag names");
	const save = dialog.getByRole("button", { name: "Save", exact: true });
	const hint = dialog.getByText("Save includes the tag you’re typing.", {
		exact: true,
	});
	const touch = await screen.evaluate(
		() => matchMedia("(pointer: coarse)").matches,
	);
	const press = (button: Locator) => (touch ? button.tap() : button.click());
	await press(edit);
	await press(input);
	await input.fill("landscape");
	await expect(hint).toBeVisible();
	await expect(dialog.getByRole("option", "Create “landscape”")).toBeVisible();
	await reviewKeyboard(screen, context, "enTag");
	await expect(input).toHaveValue("landscape");
	await press(save);
	await expect(dialog).toBeHidden();
	await screen.reload();
	await expect(root).toHaveAttribute("data-hydrated", "true");
	const badge = screen.getByText("landscape", { exact: true });
	await expect(badge).toHaveCount(1);
	if (profileFor(await screen.evaluate(() => innerWidth)))
		await badge.scrollIntoView();
	await expect(badge).toBeInViewport({ ratio: 1 });
	await capture("enTagSaved");
	await checkDetailHeader(screen, "en", { activate: true });
	await press(edit);
	await expect(hint).toHaveCount(0);
	await press(
		dialog.getByRole("button", "Remove “landscape” from this media item"),
	);
	await press(save);
	await expect(dialog).toBeHidden();
	await expect(badge).toBeHidden();
});

for (const { locale, id, fileName } of longNameFixtures) {
	test(`inspect and copy the entire long ${locale} filename from media details`, async ({
		screen,
	}) => {
		const capture = captureFor(screen);
		await screen.navigate(mediaPath(id), { waitUntil: "load" });
		if (locale === "en") await switchToEnglish(screen);
		const root = screen.locator("html");
		await expect(root).toHaveAttribute("data-hydrated", "true");
		await expect(root).toHaveAttribute("lang", locale);
		const heading = screen.getByRole("heading", {
			name: fileName,
			exact: true,
		});
		const copyLabel = locale === "ja" ? "ファイル名をコピー" : "Copy file name";
		const copy = screen.getByRole("button", {
			name: copyLabel,
			exact: true,
		});
		await expect(heading).toBeVisible();
		const touch = await screen.evaluate(
			() => matchMedia("(pointer: coarse)").matches,
		);
		const trigger = heading.getByRole("button");
		const dialog = screen.getByRole(
			"dialog",
			locale === "ja" ? "ファイル名" : "File name",
		);
		const fullName = dialog.getByText(fileName, { exact: true });
		if (touch) await expect(trigger).toBeInViewport({ ratio: 1 });
		await capture(`${locale}Name`);
		await checkDetailHeader(screen, locale, { longName: true });
		if (touch) {
			const target = await trigger.boundingBox();
			expect(target?.width).toBeGreaterThanOrEqual(44);
			expect(target?.height).toBeGreaterThanOrEqual(44);
			await trigger.tap();
			await expect(fullName).toBeInViewport({ ratio: 1 });
			expect(
				await screen.evaluate(() => {
					const text = document.querySelector('[role="dialog"] p,dialog p');
					return (
						!!text &&
						text.scrollHeight <= text.clientHeight + 1 &&
						text.scrollWidth <= text.clientWidth + 1
					);
				}),
			).toBe(true);
		} else {
			await heading.hover();
			await expect(
				screen.getByRole("tooltip", { name: fileName, exact: true }),
			).toBeVisible();
		}
		await expect(copy).toBeInViewport({ ratio: 1 });
		await capture(`${locale}NameReveal`);
		const box = await copy.boundingBox();
		if (!box) throw Error("Missing filename copy button");
		const checkCopyLabel = async () => {
			expect(
				await screen.evaluate((label) => {
					const button = Array.from(document.querySelectorAll("button")).find(
						(el) => el.getAttribute("aria-label") === label,
					);
					if (!button || !button.parentElement) return false;
					const style = getComputedStyle(button.parentElement);
					const contentWidth =
						button.parentElement.clientWidth -
						parseFloat(style.paddingLeft) -
						parseFloat(style.paddingRight);
					return (
						button.clientWidth >= contentWidth - 1 &&
						button.scrollWidth <= button.clientWidth + 1 &&
						button.scrollHeight <= button.clientHeight + 1
					);
				}, copyLabel),
			).toBe(true);
		};
		if (touch) {
			await checkCopyLabel();
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(44);
		}
		const metrics = await screen.evaluate(() => {
			const title = document.querySelector("header [data-file-name]");
			if (!title) throw Error("Missing media filename");
			const tooltip = Array.from(
				document.querySelectorAll('[role="tooltip"]'),
			).find(
				(node) =>
					node.textContent === title.textContent &&
					node.getBoundingClientRect().width > 1 &&
					node.checkVisibility({
						checkOpacity: true,
						checkVisibilityCSS: true,
					}),
			);
			return {
				width: innerWidth,
				visibleTitleWidth: title.clientWidth,
				fullTitleWidth: title.scrollWidth,
				tooltip: tooltip?.textContent ?? null,
				overflow: document.documentElement.scrollWidth > innerWidth,
			};
		});
		expect(metrics.overflow).toBe(false);
		if (!touch) expect(metrics.tooltip).toBe(fileName);
		await writeFile(
			join(reviewDirectory(), `${metrics.width}-${locale}Name.json`),
			JSON.stringify({ ...metrics, copy: box }, null, 2),
		);
		if (touch) await copy.tap();
		else await copy.click();
		const success =
			locale === "ja"
				? "クリップボードにコピーしました"
				: "Copied to clipboard";
		if (touch) {
			await expect(copy).toHaveText(success);
			await checkCopyLabel();
			await expect(fullName).toBeInViewport({ ratio: 1 });
		} else {
			await expect(
				screen.locator("header").getByText(success, { exact: true }),
			).toBeVisible();
		}
		await expect(
			screen.locator(".toast-notification").getByText(success, { exact: true }),
		).toHaveCount(0);
		await capture(`${locale}NameCopied`);
		expect(
			await screen.evaluate(
				async (expected) => (await navigator.clipboard.readText()) === expected,
				fileName,
			),
		).toBe(true);
		if (touch) {
			await dialog
				.getByRole("button", {
					name: locale === "ja" ? "閉じる" : "Close",
					exact: true,
				})
				.tap();
			await expect(dialog).toBeHidden();
			await expect(trigger).toBeFocused();
		}
		// Inspect the alternative full path in file information.
		await screen.reload();
		await expect(root).toHaveAttribute("data-hydrated", "true");
		const path = screen
			.locator("#media-detail-metadata")
			.getByText(fileName, { exact: true });
		await path.scrollIntoView();
		await checkFit(screen, path, locale + "NamePath");
		await capture(`${locale}NamePath`);
	});
}

test("review a full card and distinguish selected regions from all candidates", async ({
	screen,
}) => {
	await screen.navigate("/manager", { waitUntil: "load" });
	const capture = captureFor(screen);
	const touch = await screen.evaluate(
		() => matchMedia("(pointer: coarse)").matches,
	);
	const press = (target: Locator) => (touch ? target.tap() : target.click());
	const card = screen.locator("[data-review-card]").first();
	const button = (name: string) =>
		screen.getByRole("button", { name, exact: true });
	const checkCard = async () => {
		await card.scrollIntoView();
		await expect(card).toBeInViewport({ ratio: 1 });
		await expect(card.getByRole("checkbox")).toBeChecked();
	};
	await expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	const nav = screen.getByRole("navigation", "管理カテゴリ");
	const compact = await screen.evaluate(() =>
		Array.from(document.querySelectorAll("nav fieldset")).some(
			(el) => el.clientWidth > 0,
		),
	);
	if (compact) await press(nav.getByRole("button", /ツール/));
	const entry = nav.getByRole("button", /領域一括レビュー/);
	await press(entry);
	await expect(card).toBeVisible();
	await press(button("管理のツールに戻る"));
	await expect(button("領域一括レビューを開く")).toBeVisible();
	await expect(entry).toHaveAttribute("aria-current", "page");
	await capture("regionTools");
	await press(button("領域一括レビューを開く"));
	await expect(card).toBeVisible();
	await press(button("確認済み"));
	const resume = button("「確認待ち」を開く");
	await expect(resume).toBeVisible();
	await expect(button("未検出の600枚を一括検出")).toHaveCount(0);
	await resume.scrollIntoView();
	await expect(resume).toBeInViewport({ ratio: 1 });
	await capture("regionEmpty");
	await press(resume);
	await expect(button("確認待ち")).toHaveAttribute("aria-pressed", "true");
	await expect(card).toBeVisible();
	await press(button("未検出"));
	await expect(button("未検出の600枚を一括検出")).toBeEnabled();
	await expect(button("未検出")).toHaveAttribute("aria-pressed", "true");
	await button("未検出の600枚を一括検出").scrollIntoView();
	await capture("regionPending");
	await press(button("確認待ち"));
	await expect(button("確認待ち")).toHaveAttribute("aria-pressed", "true");
	await expect(card).toBeVisible();
	await capture("regionList");
	await press(screen.getByText("表示分をすべて選択"));
	await checkCard();
	await expect(button("登録して確認完了")).toBeInViewport({ ratio: 1 });
	await capture("regionBulk");
	await press(button("選択を解除"));
	await expect(card.getByRole("checkbox")).not.toBeChecked();
	await press(card.getByRole("button"));
	await press(
		screen
			.getByRole("region", "領域とプレビュー")
			.getByRole("checkbox", /候補/)
			.first(),
	);
	await expect(button("全2件を登録して次へ")).toBeDisabled();
	await expect(button("選択した1件を保存")).toBeEnabled();
	await button("全2件を登録して次へ").scrollIntoView();
	await capture("regionPartial");
	await press(button("選択した1件を保存"));
	await expect(screen.getByText("領域を更新しました")).toBeVisible();
	await press(button("一覧に戻る"));
	await expect(card).toBeVisible();
	await expect(
		screen.locator("[data-review-card] [aria-checked=true]"),
	).toHaveCount(0);
	await expect(button("登録して確認完了")).toHaveCount(0);
	await card.scrollIntoView();
	await capture("regionSaved");
	await switchToEnglish(screen);
	await expect(screen.locator("html")).toHaveAttribute("lang", "en");
	await expect(screen.locator("html")).toHaveAttribute("data-hydrated", "true");
	const detect = "Detect people in all 600 pending images";
	await expect(button(detect)).toBeEnabled();
	await checkButtonLayout(screen, "section header button", [detect]);
	await press(screen.getByText("Select all loaded items"));
	await checkCard();
	await checkButtonLayout(screen, "section footer button", [
		"Clear selection",
		"Register and finish",
	]);
	await expect(button("Register and finish")).toBeInViewport({ ratio: 1 });
	const numbers = await screen.evaluate(() =>
		Array.from(document.querySelectorAll("[data-review-suffix]")).map((el) =>
			el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1
				? el.textContent
				: null,
		),
	);
	expect(numbers.sort((a, b) => (a ?? "").localeCompare(b ?? ""))).toEqual([
		"0001",
		"0002",
	]);
	await capture("regionEnglishBulk");
	await press(card.getByRole("button"));
	const finish = screen.getByRole(
		"button",
		/^Register all \([12]\) and continue$/,
	);
	await expect(finish).toBeEnabled();
	await finish.scrollIntoView();
	await checkButtonLayout(screen, "section header button", [
		await screen.evaluate(
			() =>
				document
					.querySelector('button[aria-keyshortcuts="Shift+Enter"]')
					?.textContent?.trim() ?? "",
		),
	]);
	await capture("regionEnglishEditor");
});
