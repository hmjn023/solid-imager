import type { Page } from "@playwright/test";
import { expectDomPreserved } from "./support/dom";
import {
	E2E_PRIMARY_MEDIA_ID,
	E2E_SOURCE_NAME,
	sourcePath,
} from "./support/fixture";
import { expect, test, waitForAppHydration } from "./support/test";

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth -
			document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(1);
}

async function expectTextContrast(
	page: Page,
	selector: string,
	backgroundSelector: string,
): Promise<void> {
	const contrast = await page.evaluate(
		({ selector, backgroundSelector }) => {
			const element = document.querySelector(selector);
			const background = document.querySelector(backgroundSelector);
			if (
				!(element instanceof HTMLElement) ||
				!(background instanceof HTMLElement)
			) {
				throw new Error("Navigation link or drawer was not found");
			}

			const parseRgb = (color: string): number[] =>
				color
					.match(/\d+(?:\.\d+)?/g)
					?.slice(0, 3)
					.map(Number) ?? [];
			const relativeLuminance = ([red, green, blue]: number[]): number => {
				const [linearRed, linearGreen, linearBlue] = [red, green, blue].map(
					(channel) => {
						const normalized = channel / 255;
						return normalized <= 0.04045
							? normalized / 12.92
							: ((normalized + 0.055) / 1.055) ** 2.4;
					},
				);
				return 0.2126 * linearRed + 0.7152 * linearGreen + 0.0722 * linearBlue;
			};

			const foreground = relativeLuminance(
				parseRgb(window.getComputedStyle(element).color),
			);
			const drawerBackground = relativeLuminance(
				parseRgb(window.getComputedStyle(background).backgroundColor),
			);
			return (
				(Math.max(foreground, drawerBackground) + 0.05) /
				(Math.min(foreground, drawerBackground) + 0.05)
			);
		},
		{ selector, backgroundSelector },
	);
	expect(contrast).toBeGreaterThanOrEqual(4.5);
}

test("app navigation is responsive and accessible @320", async ({
	page,
}, testInfo) => {
	await page.goto("/about");
	await expect(page.locator('[data-design="workspace"]')).toBeVisible();
	await expect(page.locator("#main-content")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "メインコンテンツへ移動" }),
	).toBeAttached();
	await expectNoHorizontalOverflow(page);

	const usesMobileMenu = ["responsive-320", "responsive-390"].includes(
		testInfo.project.name,
	);
	if (!usesMobileMenu) {
		const aboutLink = page.getByRole("link", {
			name: "このアプリについて",
			exact: true,
		});
		await expect(aboutLink).toHaveAttribute("aria-current", "page");
		await expect(aboutLink).toBeVisible();
		return;
	}

	await waitForAppHydration(page);
	const menuButton = page.getByRole("button", {
		includeHidden: true,
		name: "メニューを開く",
	});
	await expect(menuButton).toBeEnabled();
	await expect(menuButton).toHaveAttribute("aria-haspopup", "dialog");
	await menuButton.click();
	const dialog = page.getByRole("dialog", { name: "ナビゲーション" });
	await expect(dialog).toBeVisible();
	await expect(menuButton).toHaveAttribute("aria-controls", /-content$/);
	await expect(
		dialog.getByRole("navigation", { name: "主要ナビゲーション" }),
	).toBeVisible();
	await expect(
		dialog.getByRole("link", { name: "このアプリについて", exact: true }),
	).toHaveAttribute("aria-current", "page");
	await expect(
		dialog.getByRole("link", { name: "ライブラリ", exact: true }),
	).toBeVisible();
	await expectTextContrast(
		page,
		'[role="dialog"] a[href="/search"]',
		'[role="dialog"]',
	);

	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await expect(menuButton).toBeFocused();

	await menuButton.press("Enter");
	await expect(dialog).toBeVisible();
	await dialog.getByRole("link", { name: "ライブラリ", exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === "/search");
	await expect(dialog).toBeHidden();
	await expectNoHorizontalOverflow(page);
});

test(
	"sidebar collapse preserves navigation and the current screen @desktop-only",
	{ tag: "@dom-stability" },
	async ({ page }) => {
		await page.goto(sourcePath());
		await waitForAppHydration(page);

		const main = page.getByRole("main");
		const sidebar = page.getByRole("complementary", {
			name: "アプリケーションサイドバー",
		});
		const toggle = sidebar.getByRole("button", { name: /サイドバーを/ });
		const sources = sidebar.getByRole("button", {
			name: "ソース",
			exact: true,
		});
		const library = sidebar.getByRole("link", {
			name: "ライブラリ",
			exact: true,
		});
		const source = sidebar.getByRole("link", {
			name: new RegExp(E2E_SOURCE_NAME),
		});
		const inbox = sidebar.getByRole("button", { name: /^取り込み待ち/ });
		const quickActions = sidebar.getByRole("button", { name: "クイック操作" });
		const media = main.locator(`[data-media-id="${E2E_PRIMARY_MEDIA_ID}"]`);
		await expect(source).toBeVisible();
		await expect(media).toBeVisible();
		const stableNodes = {
			main,
			media,
			toggle,
			sources,
			library,
			inbox,
			quickActions,
		};
		await expectDomPreserved(stableNodes, async () => {
			await toggle.focus();
			await page.keyboard.press("Enter");
			await expect(sidebar).toHaveAttribute("data-state", "collapsed");
			await expect(source).toBeHidden();
			await expect(toggle).toBeFocused();
		});

		await library.hover();
		await expect(page.getByRole("tooltip")).toHaveText("ライブラリ");
		await expectDomPreserved(stableNodes, async () => {
			await page.keyboard.press("Control+b");
			await expect(sidebar).toHaveAttribute("data-state", "expanded");
			await expect(page.getByRole("tooltip")).toBeHidden();
			await expect(source).toBeVisible();
			await expect(toggle).toBeFocused();
		});

		await toggle.click();
		await sources.press("Enter");
		await expect(sidebar).toHaveAttribute("data-state", "expanded");
		await expect(sources).toBeFocused();
		await expect(source).toBeVisible();
	},
);
